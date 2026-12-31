import type { Firestore } from "firebase-admin/firestore";

import {
  COLLECTIONS,
  type RealEstateContact,
  type RealEstateContactRequirements,
  type RealEstateContactRole,
  type RealEstateLeadStage,
  type RealEstateListingType,
  type RealEstateProperty,
  type RealEstatePropertyStatus,
  type RealEstateConversationLink,
  type RealEstateInquirySuggestion,
  type RealEstateViewing,
} from "@/lib/firebase/schema";
import { safeDocId } from "@/lib/firebase/doc-utils";
import type { RealEstateWorkspaceScope } from "./workspace";
import { assertRealEstateWriteAccess } from "./workspace";

const MAX_WORKSPACE_RECORDS = 250;

export type WorkspaceRecords<T> = {
  records: T[];
  truncated: boolean;
};

export type SaveRealEstateContactInput = {
  id?: string | null;
  fullName: string;
  emails?: string[];
  phones?: string[];
  roles?: RealEstateContactRole[];
  leadStage?: RealEstateLeadStage;
  leadSource?: string | null;
  consentStatus?: "unknown" | "opted_in" | "opted_out";
  requirements?: Partial<{
    transactionType: "buy" | "rent" | null;
    propertyTypes: string[];
    locations: string[];
    currency: string | null;
    minPrice: number | null;
    maxPrice: number | null;
    minBedrooms: number | null;
    minBathrooms: number | null;
    requiredAmenities: string[];
    moveBy: string | null;
  }>;
  notes?: string | null;
  nextFollowUpAt?: string | null;
  assignedToUserId?: string | null;
  sourceSystem?: RealEstateContact["source_system"];
  externalId?: string | null;
};

export type SaveRealEstatePropertyInput = {
  id?: string | null;
  title: string;
  propertyType: string;
  listingType: RealEstateListingType;
  status?: RealEstatePropertyStatus;
  price: number;
  currency: string;
  addressLine: string;
  city: string;
  region?: string | null;
  country: string;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  bedrooms?: number | null;
  bathrooms?: number | null;
  area?: number | null;
  areaUnit?: "sqft" | "sqm" | null;
  amenities?: string[];
  description?: string | null;
  primaryImageUrl?: string | null;
  availableFrom?: string | null;
  assignedToUserId?: string | null;
  sourceSystem?: RealEstateProperty["source_system"];
  externalId?: string | null;
};

export type CreateRealEstateViewingInput = {
  contactId: string;
  propertyId: string;
  startAt: string;
  endAt: string;
  timezone: string;
  location?: string | null;
  notes?: string | null;
  assignedToUserId?: string | null;
};

export type LinkRealEstateConversationInput = {
  externalThreadId: string;
  contactId?: string | null;
  propertyId?: string | null;
  viewingId?: string | null;
  dealId?: string | null;
  transactionId?: string | null;
};

export type BeginRealEstateViewingCalendarSyncInput = {
  viewingId: string;
  calendarEventId: string;
  notifyClient: boolean;
};

export type CompleteRealEstateViewingCalendarSyncInput = {
  viewingId: string;
  calendarEventId: string;
  calendarHtmlLink?: string | null;
  notifyClient: boolean;
  confirmedByUserId: string;
};

function normalizeText(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function normalizeComparable(value: string) {
  return normalizeText(value).toLowerCase();
}

function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

function uniqueStrings(values: string[] | undefined, normalizeValues = false) {
  const normalized = (values || [])
    .map((value) =>
      normalizeValues ? normalizeComparable(value) : normalizeText(value)
    )
    .filter(Boolean);
  return Array.from(new Set(normalized));
}

function dataWithId<T>(id: string, data: FirebaseFirestore.DocumentData) {
  return { id, ...data } as T;
}

async function listWorkspaceRecords<T>(
  db: Firestore,
  collectionName: string,
  scope: RealEstateWorkspaceScope,
  tx?: FirebaseFirestore.Transaction
): Promise<WorkspaceRecords<T>> {
  const query = db
    .collection(collectionName)
    .where("workspace_id", "==", scope.workspaceId)
    .limit(MAX_WORKSPACE_RECORDS + 1);
  const snapshot = tx ? await tx.get(query) : await query.get();

  const records = snapshot.docs
    .slice(0, MAX_WORKSPACE_RECORDS)
    .map((doc) => dataWithId<T>(doc.id, doc.data()))
    .filter((record) => {
      const candidate = record as { deleted_at?: unknown };
      return !candidate.deleted_at;
    });

  return {
    records,
    truncated: snapshot.docs.length > MAX_WORKSPACE_RECORDS,
  };
}

async function getWorkspaceRecord<T>(
  db: Firestore,
  collectionName: string,
  scope: RealEstateWorkspaceScope,
  recordId: string
) {
  const snapshot = await db.collection(collectionName).doc(recordId).get();
  if (!snapshot.exists) {
    return null;
  }

  const data = snapshot.data() || {};
  if (data.workspace_id !== scope.workspaceId || data.deleted_at) {
    return null;
  }

  return dataWithId<T>(snapshot.id, data);
}

export function listRealEstateContacts(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  tx?: FirebaseFirestore.Transaction
) {
  return listWorkspaceRecords<RealEstateContact>(
    db,
    COLLECTIONS.REAL_ESTATE_CONTACTS,
    scope, tx
  );
}

export function listRealEstateProperties(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  tx?: FirebaseFirestore.Transaction
) {
  return listWorkspaceRecords<RealEstateProperty>(
    db,
    COLLECTIONS.REAL_ESTATE_PROPERTIES,
    scope, tx
  );
}

export function listRealEstateViewings(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  tx?: FirebaseFirestore.Transaction
) {
  return listWorkspaceRecords<RealEstateViewing>(
    db,
    COLLECTIONS.REAL_ESTATE_VIEWINGS,
    scope, tx
  );
}

export function listRealEstateConversationLinks(
  db: Firestore,
  scope: RealEstateWorkspaceScope
) {
  return listWorkspaceRecords<RealEstateConversationLink>(
    db,
    COLLECTIONS.REAL_ESTATE_CONVERSATION_LINKS,
    scope
  );
}

export async function listRealEstateInquirySuggestions(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  status: RealEstateInquirySuggestion["status"] | "all" = "pending"
) {
  const result = await listWorkspaceRecords<RealEstateInquirySuggestion>(
    db,
    COLLECTIONS.REAL_ESTATE_INQUIRY_SUGGESTIONS,
    scope
  );
  return {
    records: result.records
      .filter((suggestion) => status === "all" || suggestion.status === status)
      .sort(
        (a, b) =>
          new Date(String(b.received_at)).getTime() -
          new Date(String(a.received_at)).getTime()
      ),
    truncated: result.truncated,
  };
}

export function getRealEstateContact(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  contactId: string
) {
  return getWorkspaceRecord<RealEstateContact>(
    db,
    COLLECTIONS.REAL_ESTATE_CONTACTS,
    scope,
    contactId
  );
}

export function getRealEstateProperty(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  propertyId: string
) {
  return getWorkspaceRecord<RealEstateProperty>(
    db,
    COLLECTIONS.REAL_ESTATE_PROPERTIES,
    scope,
    propertyId
  );
}

export function getRealEstateViewing(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  viewingId: string
) {
  return getWorkspaceRecord<RealEstateViewing>(
    db,
    COLLECTIONS.REAL_ESTATE_VIEWINGS,
    scope,
    viewingId
  );
}

export function getRealEstateInquirySuggestion(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  suggestionId: string
) {
  return getWorkspaceRecord<RealEstateInquirySuggestion>(
    db,
    COLLECTIONS.REAL_ESTATE_INQUIRY_SUGGESTIONS,
    scope,
    suggestionId
  );
}

export async function saveRealEstateContact(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  input: SaveRealEstateContactInput,
  createTx?: FirebaseFirestore.Transaction
) {
  assertRealEstateWriteAccess(scope);
  const now = new Date().toISOString();
  const emails = Array.from(
    new Set((input.emails || []).map(normalizeEmail).filter(Boolean))
  );
  const normalizedEmail = emails[0] || null;

  let existing: RealEstateContact | null = null;
  if (input.id) {
    existing = await getRealEstateContact(db, scope, input.id);
    if (!existing) {
      throw new Error("The contact does not exist in this real estate workspace.");
    }
  } else if (normalizedEmail) {
    const duplicateSnapshot = await db
      .collection(COLLECTIONS.REAL_ESTATE_CONTACTS)
      .where("workspace_id", "==", scope.workspaceId)
      .where("normalized_email", "==", normalizedEmail)
      .limit(1)
      .get();
    if (!duplicateSnapshot.empty) {
      const duplicate = duplicateSnapshot.docs[0];
      existing = dataWithId<RealEstateContact>(duplicate.id, duplicate.data());
    }
  }

  const contactsCollection = db.collection(COLLECTIONS.REAL_ESTATE_CONTACTS);
  const docRef = existing
    ? contactsCollection.doc(existing.id)
    : contactsCollection.doc();
  const currentRequirements = existing?.requirements;
  const requirements: RealEstateContactRequirements = {
    transaction_type:
      input.requirements?.transactionType ??
      currentRequirements?.transaction_type ??
      null,
    property_types: uniqueStrings(
      input.requirements?.propertyTypes ?? currentRequirements?.property_types
    ),
    locations: uniqueStrings(
      input.requirements?.locations ?? currentRequirements?.locations
    ),
    currency:
      input.requirements?.currency?.trim().toUpperCase() ||
      currentRequirements?.currency ||
      null,
    min_price:
      input.requirements?.minPrice ?? currentRequirements?.min_price ?? null,
    max_price:
      input.requirements?.maxPrice ?? currentRequirements?.max_price ?? null,
    min_bedrooms:
      input.requirements?.minBedrooms ??
      currentRequirements?.min_bedrooms ??
      null,
    min_bathrooms:
      input.requirements?.minBathrooms ??
      currentRequirements?.min_bathrooms ??
      null,
    required_amenities: uniqueStrings(
      input.requirements?.requiredAmenities ??
        currentRequirements?.required_amenities,
      true
    ),
    move_by:
      input.requirements?.moveBy ?? currentRequirements?.move_by ?? null,
  };

  const contact: RealEstateContact = {
    id: docRef.id,
    workspace_id: scope.workspaceId,
    org_id: scope.orgId,
    owner_user_id: existing?.owner_user_id || scope.userId,
    created_by_user_id: existing?.created_by_user_id || scope.userId,
    assigned_to_user_id:
      input.assignedToUserId ?? existing?.assigned_to_user_id ?? scope.userId,
    full_name: normalizeText(input.fullName),
    normalized_name: normalizeComparable(input.fullName),
    emails: emails.length > 0 ? emails : existing?.emails || [],
    normalized_email: normalizedEmail || existing?.normalized_email || null,
    phones: uniqueStrings(input.phones ?? existing?.phones),
    roles:
      input.roles && input.roles.length > 0
        ? Array.from(new Set(input.roles))
        : existing?.roles || [],
    lead_stage: input.leadStage || existing?.lead_stage || "new",
    lead_source: input.leadSource ?? existing?.lead_source ?? null,
    consent_status:
      input.consentStatus || existing?.consent_status || "unknown",
    requirements,
    notes: input.notes ?? existing?.notes ?? null,
    last_contact_at: existing?.last_contact_at || null,
    next_follow_up_at:
      input.nextFollowUpAt ?? existing?.next_follow_up_at ?? null,
    source_system: input.sourceSystem || existing?.source_system || "manual",
    external_id: input.externalId ?? existing?.external_id ?? null,
    version: (existing?.version || 0) + 1,
    created_at: existing?.created_at || now,
    updated_at: now,
    deleted_at: null,
  };

  if (createTx) {
    if (existing) throw new Error("A create-only review cannot overwrite a record.");
    createTx.create(docRef, contact);
  } else await docRef.set(contact, { merge: false });
  return { contact, created: !existing };
}

export async function saveRealEstateProperty(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  input: SaveRealEstatePropertyInput,
  createTx?: FirebaseFirestore.Transaction
) {
  assertRealEstateWriteAccess(scope);
  const now = new Date().toISOString();
  const existing = input.id
    ? await getRealEstateProperty(db, scope, input.id)
    : null;
  if (input.id && !existing) {
    throw new Error("The property does not exist in this real estate workspace.");
  }

  const propertiesCollection = db.collection(COLLECTIONS.REAL_ESTATE_PROPERTIES);
  const docRef = existing
    ? propertiesCollection.doc(existing.id)
    : propertiesCollection.doc();
  const property: RealEstateProperty = {
    id: docRef.id,
    workspace_id: scope.workspaceId,
    org_id: scope.orgId,
    owner_user_id: existing?.owner_user_id || scope.userId,
    created_by_user_id: existing?.created_by_user_id || scope.userId,
    assigned_to_user_id:
      input.assignedToUserId ?? existing?.assigned_to_user_id ?? scope.userId,
    title: normalizeText(input.title),
    normalized_title: normalizeComparable(input.title),
    property_type: normalizeText(input.propertyType),
    listing_type: input.listingType,
    status: input.status || existing?.status || "draft",
    price: input.price,
    currency: input.currency.trim().toUpperCase(),
    address_line: normalizeText(input.addressLine),
    city: normalizeText(input.city),
    region: input.region ? normalizeText(input.region) : null,
    country: normalizeText(input.country),
    postal_code: input.postalCode ? normalizeText(input.postalCode) : null,
    latitude: input.latitude ?? existing?.latitude ?? null,
    longitude: input.longitude ?? existing?.longitude ?? null,
    bedrooms: input.bedrooms ?? existing?.bedrooms ?? null,
    bathrooms: input.bathrooms ?? existing?.bathrooms ?? null,
    area: input.area ?? existing?.area ?? null,
    area_unit: input.areaUnit ?? existing?.area_unit ?? null,
    amenities: uniqueStrings(input.amenities ?? existing?.amenities, true),
    description: input.description ?? existing?.description ?? null,
    primary_image_url:
      input.primaryImageUrl ?? existing?.primary_image_url ?? null,
    available_from: input.availableFrom ?? existing?.available_from ?? null,
    source_system: input.sourceSystem || existing?.source_system || "manual",
    external_id: input.externalId ?? existing?.external_id ?? null,
    version: (existing?.version || 0) + 1,
    created_at: existing?.created_at || now,
    updated_at: now,
    deleted_at: null,
  };

  if (createTx) {
    if (existing) throw new Error("A create-only review cannot overwrite a record.");
    createTx.create(docRef, property);
  } else await docRef.set(property, { merge: false });
  return { property, created: !existing };
}

export async function createRealEstateViewing(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  input: CreateRealEstateViewingInput,
  createTx?: FirebaseFirestore.Transaction
) {
  assertRealEstateWriteAccess(scope);
  const [contact, property] = await Promise.all([
    getRealEstateContact(db, scope, input.contactId),
    getRealEstateProperty(db, scope, input.propertyId),
  ]);
  if (!contact || !property) {
    throw new Error(
      "The selected contact or property is not available in this real estate workspace."
    );
  }

  const now = new Date().toISOString();
  const id = safeDocId(
    scope.workspaceId,
    input.contactId,
    input.propertyId,
    input.startAt
  );
  const docRef = db.collection(COLLECTIONS.REAL_ESTATE_VIEWINGS).doc(id);
  const existingSnapshot = createTx ? await createTx.get(docRef) : await docRef.get();
  if (existingSnapshot.exists) {
    const existing = dataWithId<RealEstateViewing>(id, existingSnapshot.data() || {});
    if (existing.workspace_id !== scope.workspaceId) {
      throw new Error("The proposed viewing identifier is already in use.");
    }
    return { viewing: existing, created: false, contact, property };
  }

  const viewing: RealEstateViewing = {
    id,
    workspace_id: scope.workspaceId,
    org_id: scope.orgId,
    owner_user_id: scope.userId,
    created_by_user_id: scope.userId,
    assigned_to_user_id: input.assignedToUserId ?? scope.userId,
    contact_id: contact.id,
    property_id: property.id,
    status: "proposed",
    start_at: input.startAt,
    end_at: input.endAt,
    timezone: input.timezone,
    location: input.location ?? property.address_line,
    notes: input.notes ?? null,
    calendar_event_id: null,
    calendar_html_link: null,
    calendar_sync_status: "not_started",
    calendar_sync_error: null,
    client_notification_status: "not_requested",
    confirmed_at: null,
    confirmed_by_user_id: null,
    version: 1,
    created_at: now,
    updated_at: now,
    deleted_at: null,
  };

  if (createTx) createTx.create(docRef, viewing);
  else await docRef.create(viewing);
  return { viewing, created: true, contact, property };
}

export async function linkRealEstateConversation(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  input: LinkRealEstateConversationInput
) {
  assertRealEstateWriteAccess(scope);
  if (
    !input.contactId &&
    !input.propertyId &&
    !input.viewingId &&
    !input.dealId &&
    !input.transactionId
  ) {
    throw new Error("Link the conversation to at least one real estate record.");
  }

  const [contact, property] = await Promise.all([
    input.contactId
      ? getRealEstateContact(db, scope, input.contactId)
      : Promise.resolve(null),
    input.propertyId
      ? getRealEstateProperty(db, scope, input.propertyId)
      : Promise.resolve(null),
  ]);
  if (input.contactId && !contact) {
    throw new Error("The selected contact is not available in this workspace.");
  }
  if (input.propertyId && !property) {
    throw new Error("The selected property is not available in this workspace.");
  }

  const now = new Date().toISOString();
  const id = safeDocId(scope.workspaceId, "gmail", input.externalThreadId);
  const docRef = db
    .collection(COLLECTIONS.REAL_ESTATE_CONVERSATION_LINKS)
    .doc(id);
  const current = await docRef.get();
  const currentData = current.data() as Partial<RealEstateConversationLink> | undefined;
  const link: RealEstateConversationLink = {
    id,
    workspace_id: scope.workspaceId,
    org_id: scope.orgId,
    owner_user_id: scope.userId,
    channel: "gmail",
    external_thread_id: input.externalThreadId,
    contact_id: input.contactId ?? currentData?.contact_id ?? null,
    property_id: input.propertyId ?? currentData?.property_id ?? null,
    viewing_id: input.viewingId ?? currentData?.viewing_id ?? null,
    deal_id: input.dealId ?? currentData?.deal_id ?? null,
    transaction_id:
      input.transactionId ?? currentData?.transaction_id ?? null,
    linked_by_user_id: scope.userId,
    created_at: currentData?.created_at || now,
    updated_at: now,
  };

  await docRef.set(link, { merge: false });
  return { link, created: !current.exists };
}

function emptyContactRequirements(): RealEstateContactRequirements {
  return {
    transaction_type: null,
    property_types: [],
    locations: [],
    currency: null,
    min_price: null,
    max_price: null,
    min_bedrooms: null,
    min_bathrooms: null,
    required_amenities: [],
    move_by: null,
  };
}

export async function acceptRealEstateInquirySuggestion(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  suggestionId: string
) {
  assertRealEstateWriteAccess(scope);
  const suggestionRef = db
    .collection(COLLECTIONS.REAL_ESTATE_INQUIRY_SUGGESTIONS)
    .doc(suggestionId);

  return db.runTransaction(async (transaction) => {
    const suggestionSnapshot = await transaction.get(suggestionRef);
    if (!suggestionSnapshot.exists) {
      throw new Error("The Gmail inquiry suggestion no longer exists.");
    }

    const suggestion = dataWithId<RealEstateInquirySuggestion>(
      suggestionSnapshot.id,
      suggestionSnapshot.data() || {}
    );
    if (suggestion.workspace_id !== scope.workspaceId) {
      throw new Error("The Gmail inquiry suggestion is not available in this workspace.");
    }
    if (suggestion.status === "dismissed") {
      throw new Error("The Gmail inquiry suggestion was dismissed and cannot be accepted.");
    }

    const contactCollection = db.collection(COLLECTIONS.REAL_ESTATE_CONTACTS);
    const matchingContacts = suggestion.contact_id
      ? null
      : await transaction.get(
          contactCollection
            .where("workspace_id", "==", scope.workspaceId)
            .where("normalized_email", "==", normalizeEmail(suggestion.sender_email))
            .limit(5)
        );
    const matchedContact = matchingContacts?.docs.find(
      (candidate) => !candidate.data().deleted_at
    );
    const contactRef = suggestion.contact_id
      ? contactCollection.doc(suggestion.contact_id)
      : matchedContact?.ref || contactCollection.doc();
    const propertyRef = suggestion.property_id
      ? db.collection(COLLECTIONS.REAL_ESTATE_PROPERTIES).doc(suggestion.property_id)
      : null;
    const linkRef = db
      .collection(COLLECTIONS.REAL_ESTATE_CONVERSATION_LINKS)
      .doc(safeDocId(scope.workspaceId, "gmail", suggestion.external_thread_id));

    const contactSnapshot = suggestion.contact_id
      ? await transaction.get(contactRef)
      : matchedContact || null;
    const propertySnapshot = propertyRef
      ? await transaction.get(propertyRef)
      : null;
    const linkSnapshot = await transaction.get(linkRef);

    if (
      contactSnapshot &&
      (!contactSnapshot.exists ||
        contactSnapshot.data()?.workspace_id !== scope.workspaceId ||
        contactSnapshot.data()?.deleted_at)
    ) {
      throw new Error("The suggested contact is no longer available in this workspace.");
    }
    if (
      propertySnapshot &&
      (!propertySnapshot.exists ||
        propertySnapshot.data()?.workspace_id !== scope.workspaceId ||
        propertySnapshot.data()?.deleted_at)
    ) {
      throw new Error("The suggested property is no longer available in this workspace.");
    }

    const now = new Date().toISOString();
    let contact: RealEstateContact;
    let contactCreated = false;
    if (contactSnapshot?.exists) {
      contact = dataWithId<RealEstateContact>(
        contactSnapshot.id,
        contactSnapshot.data() || {}
      );
    } else {
      if (!suggestion.proposed_contact) {
        throw new Error("This suggestion does not include enough contact information.");
      }
      const email = normalizeEmail(suggestion.proposed_contact.email);
      contact = {
        id: contactRef.id,
        workspace_id: scope.workspaceId,
        org_id: scope.orgId,
        owner_user_id: scope.userId,
        created_by_user_id: scope.userId,
        assigned_to_user_id: scope.userId,
        full_name: normalizeText(suggestion.proposed_contact.full_name),
        normalized_name: normalizeComparable(suggestion.proposed_contact.full_name),
        emails: [email],
        normalized_email: email,
        phones: [],
        roles: suggestion.proposed_contact.roles,
        lead_stage: "new",
        lead_source: "gmail_inquiry",
        consent_status: "unknown",
        requirements: emptyContactRequirements(),
        notes: null,
        last_contact_at: suggestion.received_at,
        next_follow_up_at: null,
        source_system: "gmail",
        external_id: email,
        version: 1,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      contactCreated = true;
    }

    const currentLink = linkSnapshot.data() as
      | Partial<RealEstateConversationLink>
      | undefined;
    const link: RealEstateConversationLink = {
      id: linkRef.id,
      workspace_id: scope.workspaceId,
      org_id: scope.orgId,
      owner_user_id: scope.userId,
      channel: "gmail",
      external_thread_id: suggestion.external_thread_id,
      contact_id: contact.id,
      property_id: suggestion.property_id ?? currentLink?.property_id ?? null,
      viewing_id: currentLink?.viewing_id ?? null,
      deal_id: currentLink?.deal_id ?? null,
      transaction_id: currentLink?.transaction_id ?? null,
      linked_by_user_id: scope.userId,
      created_at: currentLink?.created_at || now,
      updated_at: now,
    };

    if (contactCreated) transaction.create(contactRef, contact);
    transaction.set(linkRef, link, { merge: false });
    transaction.update(suggestionRef, {
      contact_id: contact.id,
      status: "accepted",
      reviewed_by_user_id: scope.userId,
      reviewed_at: now,
      updated_at: now,
    });

    return {
      suggestion: { ...suggestion, contact_id: contact.id, status: "accepted" as const },
      contact,
      property: propertySnapshot?.exists
        ? dataWithId<RealEstateProperty>(
            propertySnapshot.id,
            propertySnapshot.data() || {}
          )
        : null,
      link,
      contactCreated,
      linkCreated: !linkSnapshot.exists,
    };
  });
}

export async function dismissRealEstateInquirySuggestion(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  suggestionId: string
) {
  assertRealEstateWriteAccess(scope);
  const suggestionRef = db
    .collection(COLLECTIONS.REAL_ESTATE_INQUIRY_SUGGESTIONS)
    .doc(suggestionId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(suggestionRef);
    if (!snapshot.exists) {
      throw new Error("The Gmail inquiry suggestion no longer exists.");
    }
    const suggestion = dataWithId<RealEstateInquirySuggestion>(
      snapshot.id,
      snapshot.data() || {}
    );
    if (suggestion.workspace_id !== scope.workspaceId) {
      throw new Error("The Gmail inquiry suggestion is not available in this workspace.");
    }
    if (suggestion.status === "accepted") {
      throw new Error("An accepted Gmail inquiry suggestion cannot be dismissed.");
    }
    if (suggestion.status === "dismissed") return suggestion;

    const now = new Date().toISOString();
    transaction.update(suggestionRef, {
      status: "dismissed",
      reviewed_by_user_id: scope.userId,
      reviewed_at: now,
      updated_at: now,
    });
    return { ...suggestion, status: "dismissed" as const };
  });
}

export async function beginRealEstateViewingCalendarSync(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  input: BeginRealEstateViewingCalendarSyncInput
) {
  assertRealEstateWriteAccess(scope);
  const viewingRef = db
    .collection(COLLECTIONS.REAL_ESTATE_VIEWINGS)
    .doc(input.viewingId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(viewingRef);
    if (!snapshot.exists) {
      throw new Error("The viewing proposal no longer exists.");
    }
    const viewing = dataWithId<RealEstateViewing>(
      snapshot.id,
      snapshot.data() || {}
    );
    if (viewing.workspace_id !== scope.workspaceId || viewing.deleted_at) {
      throw new Error("The viewing proposal is not available in this workspace.");
    }
    if (viewing.status === "scheduled" && viewing.calendar_event_id) {
      return { viewing, alreadyScheduled: true };
    }
    if (viewing.status !== "proposed") {
      throw new Error(`A ${viewing.status} viewing cannot be scheduled.`);
    }
    if (
      viewing.calendar_sync_status === "creating" &&
      (viewing.client_notification_status === "pending") !== input.notifyClient
    ) {
      throw new Error(
        "This viewing is already being scheduled with a different client-notification choice."
      );
    }

    const updatedAt = new Date().toISOString();
    const updatedViewing: RealEstateViewing = {
      ...viewing,
      calendar_event_id: input.calendarEventId,
      calendar_sync_status: "creating",
      calendar_sync_error: null,
      client_notification_status: input.notifyClient ? "pending" : "not_requested",
      version: (viewing.version || 0) + 1,
      updated_at: updatedAt,
    };
    transaction.set(viewingRef, updatedViewing, { merge: false });
    return { viewing: updatedViewing, alreadyScheduled: false };
  });
}

export async function completeRealEstateViewingCalendarSync(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  input: CompleteRealEstateViewingCalendarSyncInput
) {
  assertRealEstateWriteAccess(scope);
  const viewingRef = db
    .collection(COLLECTIONS.REAL_ESTATE_VIEWINGS)
    .doc(input.viewingId);

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(viewingRef);
    if (!snapshot.exists) throw new Error("The viewing proposal no longer exists.");
    const viewing = dataWithId<RealEstateViewing>(
      snapshot.id,
      snapshot.data() || {}
    );
    if (viewing.workspace_id !== scope.workspaceId || viewing.deleted_at) {
      throw new Error("The viewing proposal is not available in this workspace.");
    }
    if (viewing.status === "scheduled" && viewing.calendar_event_id) return viewing;
    if (viewing.status !== "proposed") {
      throw new Error(`A ${viewing.status} viewing cannot be scheduled.`);
    }

    const now = new Date().toISOString();
    const completed: RealEstateViewing = {
      ...viewing,
      status: "scheduled",
      calendar_event_id: input.calendarEventId,
      calendar_html_link: input.calendarHtmlLink || null,
      calendar_sync_status: "succeeded",
      calendar_sync_error: null,
      client_notification_status: input.notifyClient
        ? "invite_requested"
        : "not_requested",
      confirmed_at: now,
      confirmed_by_user_id: input.confirmedByUserId,
      version: (viewing.version || 0) + 1,
      updated_at: now,
    };
    transaction.set(viewingRef, completed, { merge: false });
    return completed;
  });
}

export async function failRealEstateViewingCalendarSync(
  db: Firestore,
  scope: RealEstateWorkspaceScope,
  params: { viewingId: string; notifyClient: boolean; error: string }
) {
  assertRealEstateWriteAccess(scope);
  const viewingRef = db
    .collection(COLLECTIONS.REAL_ESTATE_VIEWINGS)
    .doc(params.viewingId);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(viewingRef);
    if (!snapshot.exists) return null;
    const viewing = dataWithId<RealEstateViewing>(
      snapshot.id,
      snapshot.data() || {}
    );
    if (viewing.workspace_id !== scope.workspaceId || viewing.deleted_at) {
      throw new Error("The viewing proposal is not available in this workspace.");
    }
    if (viewing.status === "scheduled") return viewing;

    const updatedAt = new Date().toISOString();
    const failed: RealEstateViewing = {
      ...viewing,
      calendar_sync_status: "failed",
      calendar_sync_error: params.error.slice(0, 500),
      client_notification_status: params.notifyClient ? "failed" : "not_requested",
      version: (viewing.version || 0) + 1,
      updated_at: updatedAt,
    };
    transaction.set(viewingRef, failed, { merge: false });
    return failed;
  });
}
