import type { Firestore } from "firebase-admin/firestore";

import {
  COLLECTIONS,
  type RealEstateContact,
  type RealEstateContactRole,
  type RealEstateInquirySuggestion,
  type RealEstateInquiryType,
  type RealEstateProperty,
} from "@/lib/firebase/schema";
import { safeDocId } from "@/lib/firebase/doc-utils";
import {
  listRealEstateContacts,
  listRealEstateProperties,
} from "@/lib/real-estate/store";
import { resolveRealEstateWorkspace } from "@/lib/real-estate/workspace";

export const REAL_ESTATE_INQUIRY_DETECTOR_VERSION = "gmail-rules-v1";

const EMAIL_PATTERN = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const REAL_ESTATE_PATTERN =
  /\b(real estate|property|properties|listing|apartment|flat|house|home|villa|condo|townhouse|plot|land|commercial space|office space|warehouse|bedroom|bedrooms|\d+\s*bhk|rent|rental|lease|buy|purchase|sale|viewing|open house|house tour|property tour|floor plan|brochure)\b/i;
const INQUIRY_PATTERN =
  /\b(interested|inquiry|enquiry|available|availability|price|pricing|budget|details|information|looking for|looking to|schedule|book|arrange|visit|view|tour|offer|send|share|could you|can you|would like|when can)\b/i;

const VIEWING_PATTERN =
  /\b(?:schedule|book|arrange|request|confirm|reschedule|join|have|do)\b.{0,45}\b(?:viewing|property tour|house tour|open house|visit)\b|\b(?:viewing|property tour|house tour|open house|visit)\b.{0,45}\b(?:schedule|book|available|availability|time|date|tomorrow|today|week|weekend)\b/i;
const OFFER_PATTERN =
  /\b(?:make|submit|place|present|revise|accept|counter|countering|increase)\b.{0,35}\boffer\b|\boffer\s+(?:of|for)\b/i;
const DOCUMENT_PATTERN =
  /\b(?:send|share|need|request|provide|see|review)\b.{0,45}\b(?:brochure|floor plan|title deed|documents?|disclosures?|inspection report|property papers?)\b/i;
const SELLER_PATTERN =
  /\b(?:sell|selling|list|listing)\b.{0,35}\b(?:my|our)\b.{0,20}\b(?:property|house|home|flat|apartment|villa|land)\b|\bproperty valuation\b/i;
const LANDLORD_PATTERN =
  /\b(?:rent out|lease out|list for rent)\b.{0,35}\b(?:my|our)?\b.{0,20}\b(?:property|house|home|flat|apartment|villa|space)\b|\bfind (?:a )?tenant\b/i;
const TENANT_PATTERN =
  /\b(?:looking|want|need|planning)\b.{0,30}\b(?:rent|lease)\b|\b(?:rent|lease)\b.{0,25}\b(?:apartment|flat|house|home|villa|office|space)\b/i;
const BUYER_PATTERN =
  /\b(?:looking|want|need|planning|ready|interested)\b.{0,35}\b(?:buy|purchase|buying)\b|\binterested in\b.{0,50}\b(?:property|listing|apartment|flat|house|home|villa|condo|plot|land)\b/i;

export type GmailInquiryMessage = {
  integrationId: string;
  externalThreadId: string;
  externalMessageId: string;
  from: string;
  subject: string;
  bodyText: string;
  receivedAt: string;
};

export type GmailInquiryDetection = {
  senderName: string | null;
  senderEmail: string;
  inquiryType: RealEstateInquiryType;
  confidence: number;
  evidence: string[];
  contactId: string | null;
  propertyId: string | null;
  proposedContact: RealEstateInquirySuggestion["proposed_contact"];
};

export type GenerateGmailInquirySuggestionsResult = {
  analyzed: number;
  detected: number;
  created: number;
  updated: number;
  reopened: number;
  workspaceId: string | null;
  skippedReason: string | null;
};

export type GmailInquirySuggestionWriteAction =
  | "create"
  | "update"
  | "reopen"
  | "skip";

export function decideGmailInquirySuggestionWrite(params: {
  current: RealEstateInquirySuggestion | null;
  externalMessageId: string;
}): GmailInquirySuggestionWriteAction {
  if (!params.current) return "create";
  if (params.current.status === "accepted") return "skip";
  if (params.current.external_message_id === params.externalMessageId) return "skip";
  return params.current.status === "dismissed" ? "reopen" : "update";
}

function normalizeText(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9@.]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function titleCase(value: string) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1).toLowerCase()}`)
    .join(" ");
}

function fallbackNameFromEmail(email: string) {
  const localPart = email.split("@", 1)[0] || "Gmail contact";
  const readable = localPart.replace(/[._+-]+/g, " ").replace(/\d+$/g, "").trim();
  return titleCase(readable || "Gmail contact").slice(0, 180);
}

export function parseGmailSender(from: string) {
  const emailMatch = from.match(EMAIL_PATTERN);
  if (!emailMatch) {
    return null;
  }

  const senderEmail = normalizeEmail(emailMatch[0]);
  const angleIndex = from.indexOf("<");
  const rawName = angleIndex >= 0 ? from.slice(0, angleIndex) : "";
  const senderName = rawName
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .trim()
    .slice(0, 180);

  return {
    senderEmail,
    senderName: senderName || null,
    proposedName: senderName || fallbackNameFromEmail(senderEmail),
  };
}

function classifyInquiry(text: string): RealEstateInquiryType {
  if (OFFER_PATTERN.test(text)) return "offer";
  if (VIEWING_PATTERN.test(text)) return "viewing_request";
  if (SELLER_PATTERN.test(text)) return "seller_inquiry";
  if (LANDLORD_PATTERN.test(text)) return "landlord_inquiry";
  if (TENANT_PATTERN.test(text)) return "tenant_inquiry";
  if (BUYER_PATTERN.test(text)) return "buyer_inquiry";
  if (DOCUMENT_PATTERN.test(text)) return "document_request";
  return "property_inquiry";
}

function rolesForInquiry(
  inquiryType: RealEstateInquiryType,
  property: RealEstateProperty | null
): RealEstateContactRole[] {
  switch (inquiryType) {
    case "seller_inquiry":
      return ["seller"];
    case "landlord_inquiry":
      return ["landlord"];
    case "tenant_inquiry":
      return ["tenant"];
    case "buyer_inquiry":
    case "offer":
      return ["buyer"];
    case "viewing_request":
    case "document_request":
    case "property_inquiry":
      return property ? [property.listing_type === "rent" ? "tenant" : "buyer"] : [];
  }
}

function significantTokens(value: string) {
  return normalizeText(value)
    .split(" ")
    .filter((token) => token.length >= 3 && !/^(the|and|for|with)$/.test(token));
}

function scorePropertyMention(property: RealEstateProperty, normalizedMessage: string) {
  let score = 0;
  const title = normalizeText(property.title);
  const address = normalizeText(property.address_line);
  const postalCode = normalizeText(property.postal_code || "");

  if (title.length >= 5 && normalizedMessage.includes(title)) score += 8;
  if (address.length >= 7 && normalizedMessage.includes(address)) score += 8;
  if (postalCode.length >= 4 && normalizedMessage.includes(postalCode)) score += 5;

  const titleTokens = significantTokens(property.title);
  if (
    titleTokens.length >= 2 &&
    titleTokens.every((token) => normalizedMessage.includes(token))
  ) {
    score += 4;
  }

  return score;
}

function findMentionedProperty(
  properties: RealEstateProperty[],
  normalizedMessage: string
) {
  const ranked = properties
    .map((property) => ({ property, score: scorePropertyMention(property, normalizedMessage) }))
    .filter((candidate) => candidate.score >= 4)
    .sort((a, b) => b.score - a.score || a.property.id.localeCompare(b.property.id));

  if (ranked.length === 0) return null;
  if (ranked.length > 1 && ranked[0].score === ranked[1].score) return null;
  return ranked[0].property;
}

function findContactByEmail(contacts: RealEstateContact[], email: string) {
  const normalized = normalizeEmail(email);
  return (
    contacts.find(
      (contact) =>
        contact.normalized_email === normalized ||
        contact.emails.some((candidate) => normalizeEmail(candidate) === normalized)
    ) || null
  );
}

function inquiryEvidenceLabel(inquiryType: RealEstateInquiryType) {
  switch (inquiryType) {
    case "viewing_request":
      return "Detected a request to schedule or arrange a property viewing";
    case "offer":
      return "Detected property-offer language";
    case "seller_inquiry":
      return "Detected an owner asking about selling or valuing a property";
    case "landlord_inquiry":
      return "Detected an owner asking about renting out a property";
    case "tenant_inquiry":
      return "Detected a rental search inquiry";
    case "buyer_inquiry":
      return "Detected a property purchase inquiry";
    case "document_request":
      return "Detected a request for property documents or marketing material";
    case "property_inquiry":
      return "Detected property inquiry language";
  }
}

export function detectGmailRealEstateInquiry(params: {
  message: GmailInquiryMessage;
  contacts: RealEstateContact[];
  properties: RealEstateProperty[];
}): GmailInquiryDetection | null {
  const sender = parseGmailSender(params.message.from);
  if (!sender) return null;

  const combinedText = `${params.message.subject}\n${params.message.bodyText}`.slice(
    0,
    40_000
  );
  const normalizedMessage = normalizeText(combinedText);
  const inquiryType = classifyInquiry(combinedText);
  const mentionedProperty = findMentionedProperty(
    params.properties,
    normalizedMessage
  );
  const existingContact = findContactByEmail(params.contacts, sender.senderEmail);
  const hasRealEstateLanguage = REAL_ESTATE_PATTERN.test(combinedText);
  const hasInquiryLanguage = INQUIRY_PATTERN.test(combinedText);
  const hasSpecificIntent = inquiryType !== "property_inquiry";

  if (
    (!hasRealEstateLanguage && !mentionedProperty && !hasSpecificIntent) ||
    (!hasInquiryLanguage && !mentionedProperty && !hasSpecificIntent)
  ) {
    return null;
  }

  let confidence = 0.2;
  if (hasRealEstateLanguage) confidence += 0.2;
  if (hasInquiryLanguage) confidence += 0.15;
  if (hasSpecificIntent) confidence += 0.2;
  if (mentionedProperty) confidence += 0.15;
  if (existingContact) confidence += 0.08;
  confidence = Math.min(0.98, Math.round(confidence * 100) / 100);
  if (confidence < 0.55) return null;

  const evidence = [inquiryEvidenceLabel(inquiryType)];
  if (existingContact) {
    evidence.push(`Sender email matches existing contact ${existingContact.full_name}`);
  }
  if (mentionedProperty) {
    evidence.push(`Message mentions ${mentionedProperty.title}`);
  }

  return {
    senderName: sender.senderName,
    senderEmail: sender.senderEmail,
    inquiryType,
    confidence,
    evidence,
    contactId: existingContact?.id || null,
    propertyId: mentionedProperty?.id || null,
    proposedContact: existingContact
      ? null
      : {
          full_name: sender.proposedName,
          email: sender.senderEmail,
          roles: rolesForInquiry(inquiryType, mentionedProperty),
        },
  };
}

function timestamp(value: string) {
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function generateGmailRealEstateSuggestions(params: {
  db: Firestore;
  userId: string;
  messages: GmailInquiryMessage[];
}): Promise<GenerateGmailInquirySuggestionsResult> {
  const emptyResult: GenerateGmailInquirySuggestionsResult = {
    analyzed: params.messages.length,
    detected: 0,
    created: 0,
    updated: 0,
    reopened: 0,
    workspaceId: null,
    skippedReason: null,
  };
  if (params.messages.length === 0) return emptyResult;

  const resolution = await resolveRealEstateWorkspace(params.db, params.userId, null);
  if (!resolution.ok) {
    return { ...emptyResult, skippedReason: resolution.message };
  }
  if (!resolution.scope.canWrite) {
    return {
      ...emptyResult,
      workspaceId: resolution.scope.workspaceId,
      skippedReason: "The selected real estate workspace is read-only.",
    };
  }

  const [contactsResult, propertiesResult] = await Promise.all([
    listRealEstateContacts(params.db, resolution.scope),
    listRealEstateProperties(params.db, resolution.scope),
  ]);

  const latestByThread = new Map<
    string,
    { message: GmailInquiryMessage; detection: GmailInquiryDetection }
  >();
  for (const message of params.messages) {
    const detection = detectGmailRealEstateInquiry({
      message,
      contacts: contactsResult.records,
      properties: propertiesResult.records,
    });
    if (!detection) continue;

    const current = latestByThread.get(message.externalThreadId);
    if (!current || timestamp(message.receivedAt) >= timestamp(current.message.receivedAt)) {
      latestByThread.set(message.externalThreadId, { message, detection });
    }
  }

  const candidates = Array.from(latestByThread.values());
  if (candidates.length === 0) {
    return {
      ...emptyResult,
      workspaceId: resolution.scope.workspaceId,
    };
  }

  const collection = params.db.collection(
    COLLECTIONS.REAL_ESTATE_INQUIRY_SUGGESTIONS
  );
  const refs = candidates.map(({ message }) =>
    collection.doc(
      safeDocId(resolution.scope.workspaceId, "gmail", message.externalThreadId)
    )
  );
  const currentSnapshots = await params.db.getAll(...refs);
  const batch = params.db.batch();
  const now = new Date().toISOString();
  let writes = 0;
  let created = 0;
  let updated = 0;
  let reopened = 0;

  candidates.forEach(({ message, detection }, index) => {
    const snapshot = currentSnapshots[index];
    const current = snapshot.exists
      ? (snapshot.data() as RealEstateInquirySuggestion)
      : null;
    const action = decideGmailInquirySuggestionWrite({
      current,
      externalMessageId: message.externalMessageId,
    });
    if (action === "skip") return;

    const suggestion: RealEstateInquirySuggestion = {
      id: refs[index].id,
      workspace_id: resolution.scope.workspaceId,
      org_id: resolution.scope.orgId,
      owner_user_id: params.userId,
      integration_id: message.integrationId,
      channel: "gmail",
      external_thread_id: message.externalThreadId,
      external_message_id: message.externalMessageId,
      sender_name: detection.senderName,
      sender_email: detection.senderEmail,
      subject: (message.subject.trim() || "(no subject)").slice(0, 300),
      received_at: message.receivedAt,
      inquiry_type: detection.inquiryType,
      confidence: detection.confidence,
      evidence: detection.evidence,
      contact_id: detection.contactId,
      property_id: detection.propertyId,
      proposed_contact: detection.proposedContact,
      status: "pending",
      detector_version: REAL_ESTATE_INQUIRY_DETECTOR_VERSION,
      reviewed_by_user_id: null,
      reviewed_at: null,
      created_at: current?.created_at || now,
      updated_at: now,
    };

    batch.set(refs[index], suggestion, { merge: false });
    writes += 1;
    if (action === "create") created += 1;
    else if (action === "reopen") reopened += 1;
    else updated += 1;
  });

  if (writes > 0) await batch.commit();
  return {
    analyzed: params.messages.length,
    detected: candidates.length,
    created,
    updated,
    reopened,
    workspaceId: resolution.scope.workspaceId,
    skippedReason: null,
  };
}
