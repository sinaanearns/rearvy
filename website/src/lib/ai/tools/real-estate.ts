import { tool } from "ai";
import { z } from "zod";

import type { ToolContext } from "../types";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createServerLogger } from "@/lib/server-logger";
import type {
  RealEstateContact,
  RealEstateContactRequirements,
  RealEstateInquirySuggestion,
  RealEstateProperty,
} from "@/lib/firebase/schema";
import {
  createCalendarEvent as createGoogleCalendarEvent,
  listCalendarEvents,
} from "@/lib/integrations/google-calendar/client";
import {
  propertyMatchesSearch,
  rankPropertyMatches,
} from "@/lib/real-estate/matching";
import {
  acceptRealEstateInquirySuggestion,
  beginRealEstateViewingCalendarSync,
  completeRealEstateViewingCalendarSync,
  createRealEstateViewing,
  dismissRealEstateInquirySuggestion,
  failRealEstateViewingCalendarSync,
  getRealEstateContact,
  getRealEstateProperty,
  getRealEstateViewing,
  linkRealEstateConversation,
  listRealEstateContacts,
  listRealEstateConversationLinks,
  listRealEstateInquirySuggestions,
  listRealEstateProperties,
  listRealEstateViewings,
  saveRealEstateContact,
  saveRealEstateProperty,
} from "@/lib/real-estate/store";
import {
  buildRealEstateCalendarEventId,
  buildRealEstateViewingCalendarEvent,
  findRealEstateViewingConflicts,
  getRealEstateViewingClientEmail,
} from "@/lib/real-estate/viewing-calendar";
import {
  resolveRealEstateWorkspace,
  type RealEstateWorkspaceScope,
} from "@/lib/real-estate/workspace";

const log = createServerLogger("RealEstateTool");

const workspaceIdSchema = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .optional()
  .describe(
    "Optional workspace ID returned by getRealEstateWorkspaces. Omit when the account has one organization."
  );

const contactRoleSchema = z.enum([
  "buyer",
  "seller",
  "landlord",
  "tenant",
  "investor",
  "referral",
  "vendor",
]);

const leadStageSchema = z.enum([
  "new",
  "qualifying",
  "active",
  "viewing",
  "offer",
  "under_contract",
  "won",
  "lost",
  "nurture",
]);

const propertyStatusSchema = z.enum([
  "draft",
  "active",
  "under_offer",
  "sold",
  "rented",
  "withdrawn",
]);

type RealEstateWorkspaceToolError = {
  kind: "real-estate-workspaces";
  ok: false;
  errorCode: "WORKSPACE_NOT_FOUND" | "WORKSPACE_SELECTION_REQUIRED";
  message: string;
  workspaces: Array<{
    workspaceId: string;
    orgId: string | null;
    name: string;
    canWrite: boolean;
  }>;
};

async function resolveScope(
  ctx: ToolContext,
  workspaceId?: string | null
): Promise<
  | { ok: true; scope: RealEstateWorkspaceScope }
  | { ok: false; result: RealEstateWorkspaceToolError }
> {
  const resolution = await resolveRealEstateWorkspace(
    ctx.adminDb,
    ctx.userId,
    workspaceId
  );
  if (!resolution.ok) {
    return {
      ok: false,
      result: {
        kind: "real-estate-workspaces",
        ok: false,
        errorCode: resolution.errorCode,
        message: resolution.message,
        workspaces: resolution.options,
      },
    };
  }

  return { ok: true, scope: resolution.scope };
}

function serializeProperty(property: RealEstateProperty) {
  return {
    id: property.id,
    title: property.title,
    propertyType: property.property_type,
    listingType: property.listing_type,
    status: property.status,
    price: property.price,
    currency: property.currency,
    address: property.address_line,
    city: property.city,
    region: property.region,
    country: property.country,
    latitude: property.latitude,
    longitude: property.longitude,
    bedrooms: property.bedrooms,
    bathrooms: property.bathrooms,
    area: property.area,
    areaUnit: property.area_unit,
    amenities: property.amenities,
    description: property.description,
    primaryImageUrl: property.primary_image_url,
    availableFrom: property.available_from,
  };
}

function serializeInquirySuggestion(
  suggestion: RealEstateInquirySuggestion,
  contacts: Map<string, RealEstateContact>,
  properties: Map<string, RealEstateProperty>
) {
  const contact = suggestion.contact_id
    ? contacts.get(suggestion.contact_id) || null
    : null;
  const property = suggestion.property_id
    ? properties.get(suggestion.property_id) || null
    : null;
  return {
    id: suggestion.id,
    status: suggestion.status,
    threadId: suggestion.external_thread_id,
    messageId: suggestion.external_message_id,
    senderName: suggestion.sender_name,
    senderEmail: suggestion.sender_email,
    subject: suggestion.subject,
    receivedAt: suggestion.received_at,
    inquiryType: suggestion.inquiry_type,
    confidence: suggestion.confidence,
    confidencePercent: Math.round(suggestion.confidence * 100),
    evidence: suggestion.evidence,
    contact: contact
      ? {
          id: contact.id,
          fullName: contact.full_name,
          email: contact.normalized_email,
          willCreate: false,
        }
      : suggestion.proposed_contact
        ? {
            id: null,
            fullName: suggestion.proposed_contact.full_name,
            email: suggestion.proposed_contact.email,
            roles: suggestion.proposed_contact.roles,
            willCreate: true,
          }
        : null,
    property: property ? serializeProperty(property) : null,
  };
}

async function loadViewingContext(
  ctx: ToolContext,
  scope: RealEstateWorkspaceScope,
  viewingId: string
) {
  const viewing = await getRealEstateViewing(ctx.adminDb, scope, viewingId);
  if (!viewing) return null;
  const [contact, property] = await Promise.all([
    getRealEstateContact(ctx.adminDb, scope, viewing.contact_id),
    getRealEstateProperty(ctx.adminDb, scope, viewing.property_id),
  ]);
  if (!contact || !property) return null;
  return { viewing, contact, property };
}

function isDue(value: unknown, before: number) {
  if (!value) return false;
  const timestamp = new Date(String(value)).getTime();
  return Number.isFinite(timestamp) && timestamp <= before;
}

function missingContactCriteria(requirements: RealEstateContactRequirements) {
  const missing: string[] = [];
  if (!requirements.transaction_type) missing.push("buy or rent intent");
  if (requirements.locations.length === 0) missing.push("preferred location");
  if (requirements.max_price === null) missing.push("maximum budget");
  return missing;
}

export function getRealEstateWorkspaces(ctx: ToolContext) {
  return tool({
    description:
      "List the personal and organization real estate workspaces available to the current user. Call this when another real estate tool says workspace selection is required.",
    inputSchema: z.object({}),
    execute: async () => {
      const resolution = await resolveRealEstateWorkspace(
        ctx.adminDb,
        ctx.userId,
        null
      );
      return {
        kind: "real-estate-workspaces",
        ok: true,
        selectedWorkspace: resolution.ok ? resolution.scope.workspaceId : null,
        selectionRequired: !resolution.ok,
        workspaces: resolution.options,
        message: resolution.ok
          ? `Using ${resolution.scope.name}.`
          : resolution.message,
      };
    },
  });
}

export function getRealEstateDailyBriefing(ctx: ToolContext) {
  return tool({
    description:
      "Build a real estate daily briefing from contacts, active listings, follow-ups, and viewings. Use for prompts like what needs my attention today or brief me on my brokerage.",
    inputSchema: z.object({ workspaceId: workspaceIdSchema }),
    execute: async ({ workspaceId }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;

      const [
        contactsResult,
        propertiesResult,
        viewingsResult,
        inquirySuggestionsResult,
      ] = await Promise.all([
        listRealEstateContacts(ctx.adminDb, resolved.scope),
        listRealEstateProperties(ctx.adminDb, resolved.scope),
        listRealEstateViewings(ctx.adminDb, resolved.scope),
        listRealEstateInquirySuggestions(ctx.adminDb, resolved.scope, "pending"),
      ]);
      const now = Date.now();
      const nextSevenDays = now + 7 * 24 * 60 * 60 * 1000;
      const activeListings = propertiesResult.records.filter(
        (property) => property.status === "active"
      );
      const followUpsDue = contactsResult.records.filter((contact) =>
        isDue(contact.next_follow_up_at, now)
      );
      const newLeads = contactsResult.records.filter(
        (contact) => contact.lead_stage === "new"
      );
      const upcomingViewings = viewingsResult.records
        .filter(
          (viewing) =>
            ["proposed", "scheduled"].includes(viewing.status) &&
            isDue(viewing.start_at, nextSevenDays) &&
            !isDue(viewing.start_at, now - 1)
        )
        .sort(
          (a, b) =>
            new Date(String(a.start_at)).getTime() -
            new Date(String(b.start_at)).getTime()
        );

      return {
        kind: "real-estate-daily-briefing",
        ok: true,
        workspace: {
          id: resolved.scope.workspaceId,
          name: resolved.scope.name,
        },
        metrics: {
          newLeads: newLeads.length,
          followUpsDue: followUpsDue.length,
          activeListings: activeListings.length,
          upcomingViewings: upcomingViewings.length,
          inquiriesToReview: inquirySuggestionsResult.records.length,
        },
        priorities: [
          ...inquirySuggestionsResult.records.slice(0, 5).map((suggestion) => ({
            type: "gmail_inquiry",
            id: suggestion.id,
            title: `Review Gmail inquiry from ${suggestion.sender_name || suggestion.sender_email}`,
            dueAt: suggestion.received_at,
          })),
          ...followUpsDue.slice(0, 5).map((contact) => ({
            type: "follow_up",
            id: contact.id,
            title: `Follow up with ${contact.full_name}`,
            dueAt: contact.next_follow_up_at,
          })),
          ...upcomingViewings.slice(0, 5).map((viewing) => ({
            type: "viewing",
            id: viewing.id,
            title: "Upcoming property viewing",
            dueAt: viewing.start_at,
          })),
        ].slice(0, 8),
        dataLimitReached:
          contactsResult.truncated ||
          propertiesResult.truncated ||
          viewingsResult.truncated ||
          inquirySuggestionsResult.truncated,
        message:
          contactsResult.records.length === 0 &&
          propertiesResult.records.length === 0
            ? "No real estate contacts or properties have been added to this workspace yet."
            : "Real estate briefing prepared from the selected workspace.",
      };
    },
  });
}

export function searchRealEstateProperties(ctx: ToolContext) {
  return tool({
    description:
      "Search the user's real estate property inventory by listing type, status, location, budget, bedrooms, bathrooms, property type, or amenities.",
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      query: z.string().trim().max(200).optional(),
      listingType: z.enum(["sale", "rent"]).optional(),
      status: propertyStatusSchema.optional().default("active"),
      city: z.string().trim().max(120).optional(),
      propertyType: z.string().trim().max(120).optional(),
      currency: z.string().trim().length(3).optional(),
      minPrice: z.number().nonnegative().optional(),
      maxPrice: z.number().nonnegative().optional(),
      minBedrooms: z.number().nonnegative().optional(),
      minBathrooms: z.number().nonnegative().optional(),
      requiredAmenities: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
      limit: z.number().int().min(1).max(20).optional().default(10),
    }),
    execute: async ({ workspaceId, limit, ...filters }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const result = await listRealEstateProperties(ctx.adminDb, resolved.scope);
      const properties = result.records
        .filter((property) => propertyMatchesSearch(property, filters))
        .sort((a, b) => a.price - b.price)
        .slice(0, limit)
        .map(serializeProperty);

      return {
        kind: "real-estate-properties",
        ok: true,
        workspace: {
          id: resolved.scope.workspaceId,
          name: resolved.scope.name,
        },
        properties,
        resultCount: properties.length,
        dataLimitReached: result.truncated,
        message:
          properties.length === 0
            ? "No properties in this workspace match those filters."
            : `Found ${properties.length} matching ${
                properties.length === 1 ? "property" : "properties"
              }.`,
      };
    },
  });
}

export function getRealEstateContactBrief(ctx: ToolContext) {
  return tool({
    description:
      "Get a real estate contact briefing with requirements, follow-up state, linked Gmail threads, and viewings. Use before a client call or when asked what we know about a buyer, seller, landlord, or tenant.",
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      contactId: z.string().trim().min(1).max(180),
    }),
    execute: async ({ workspaceId, contactId }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const [contact, viewingsResult, linksResult] = await Promise.all([
        getRealEstateContact(ctx.adminDb, resolved.scope, contactId),
        listRealEstateViewings(ctx.adminDb, resolved.scope),
        listRealEstateConversationLinks(ctx.adminDb, resolved.scope),
      ]);
      if (!contact) {
        return {
          kind: "real-estate-contact-brief",
          ok: false,
          message: "That contact is not available in the selected workspace.",
        };
      }

      const viewings = viewingsResult.records
        .filter((viewing) => viewing.contact_id === contact.id)
        .sort(
          (a, b) =>
            new Date(String(b.start_at)).getTime() -
            new Date(String(a.start_at)).getTime()
        )
        .slice(0, 10);
      const gmailThreadIds = linksResult.records
        .filter((link) => link.contact_id === contact.id && link.channel === "gmail")
        .map((link) => link.external_thread_id);

      return {
        kind: "real-estate-contact-brief",
        ok: true,
        workspace: {
          id: resolved.scope.workspaceId,
          name: resolved.scope.name,
        },
        contact: {
          id: contact.id,
          fullName: contact.full_name,
          emails: contact.emails,
          phones: contact.phones,
          roles: contact.roles,
          leadStage: contact.lead_stage,
          leadSource: contact.lead_source,
          consentStatus: contact.consent_status,
          requirements: contact.requirements,
          notes: contact.notes,
          lastContactAt: contact.last_contact_at,
          nextFollowUpAt: contact.next_follow_up_at,
        },
        missingCriteria: missingContactCriteria(contact.requirements),
        gmailThreadIds,
        viewings: viewings.map((viewing) => ({
          id: viewing.id,
          propertyId: viewing.property_id,
          status: viewing.status,
          startAt: viewing.start_at,
          endAt: viewing.end_at,
        })),
        dataLimitReached: viewingsResult.truncated || linksResult.truncated,
      };
    },
  });
}

export function matchRealEstateProperties(ctx: ToolContext) {
  return tool({
    description:
      "Rank active properties against a contact's saved real estate requirements and explain matches and gaps. Never infer protected characteristics.",
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      contactId: z.string().trim().min(1).max(180),
      limit: z.number().int().min(1).max(10).optional().default(5),
    }),
    execute: async ({ workspaceId, contactId, limit }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const [contact, propertiesResult] = await Promise.all([
        getRealEstateContact(ctx.adminDb, resolved.scope, contactId),
        listRealEstateProperties(ctx.adminDb, resolved.scope),
      ]);
      if (!contact) {
        return {
          kind: "real-estate-property-matches",
          ok: false,
          message: "That contact is not available in the selected workspace.",
        };
      }

      const missingCriteria = missingContactCriteria(contact.requirements);
      const matches = rankPropertyMatches(
        propertiesResult.records,
        contact.requirements,
        limit
      ).map((match) => ({
        property: serializeProperty(match.property),
        score: match.score,
        reasons: match.reasons,
        gaps: match.gaps,
      }));

      return {
        kind: "real-estate-property-matches",
        ok: true,
        workspace: {
          id: resolved.scope.workspaceId,
          name: resolved.scope.name,
        },
        contact: { id: contact.id, fullName: contact.full_name },
        missingCriteria,
        matches,
        dataLimitReached: propertiesResult.truncated,
        message:
          missingCriteria.length > 0
            ? `Matches are provisional because ${missingCriteria.join(", ")} is missing.`
            : `Ranked ${matches.length} properties for ${contact.full_name}.`,
      };
    },
  });
}

export function saveRealEstateContactTool(ctx: ToolContext) {
  return tool({
    description:
      "Create or update a buyer, seller, landlord, tenant, investor, referral, or vendor in the real estate workspace. This is a write action and always requires user approval.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      id: z.string().trim().min(1).max(180).optional(),
      fullName: z.string().trim().min(1).max(180),
      emails: z.array(z.string().trim().email().max(320)).max(10).optional(),
      phones: z.array(z.string().trim().min(3).max(40)).max(10).optional(),
      roles: z.array(contactRoleSchema).min(1).max(7).optional(),
      leadStage: leadStageSchema.optional(),
      leadSource: z.string().trim().max(120).nullable().optional(),
      consentStatus: z.enum(["unknown", "opted_in", "opted_out"]).optional(),
      requirements: z
        .object({
          transactionType: z.enum(["buy", "rent"]).nullable().optional(),
          propertyTypes: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
          locations: z.array(z.string().trim().min(1).max(160)).max(20).optional(),
          currency: z.string().trim().length(3).nullable().optional(),
          minPrice: z.number().nonnegative().nullable().optional(),
          maxPrice: z.number().nonnegative().nullable().optional(),
          minBedrooms: z.number().nonnegative().nullable().optional(),
          minBathrooms: z.number().nonnegative().nullable().optional(),
          requiredAmenities: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
          moveBy: z.string().trim().nullable().optional(),
        })
        .optional(),
      notes: z.string().trim().max(5000).nullable().optional(),
      nextFollowUpAt: z.string().trim().nullable().optional(),
      assignedToUserId: z.string().trim().max(180).nullable().optional(),
      sourceSystem: z.enum(["manual", "gmail", "csv", "api", "connector"]).optional(),
      externalId: z.string().trim().max(300).nullable().optional(),
    }),
    execute: async ({ workspaceId, ...input }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const result = await saveRealEstateContact(ctx.adminDb, resolved.scope, input);
      await writeAuditEvent({
        userId: ctx.userId,
        category: "real_estate",
        action: result.created ? "create_contact" : "update_contact",
        resourceId: result.contact.id,
        metadata: { workspaceId: resolved.scope.workspaceId },
        severity: "medium",
      });
      return {
        kind: "real-estate-record-saved",
        ok: true,
        recordType: "contact",
        created: result.created,
        workspace: { id: resolved.scope.workspaceId, name: resolved.scope.name },
        record: {
          id: result.contact.id,
          title: result.contact.full_name,
          subtitle: `${result.contact.roles.join(", ")} · ${result.contact.lead_stage}`,
        },
        message: result.created ? "Contact created." : "Contact updated.",
      };
    },
  });
}

export function saveRealEstatePropertyTool(ctx: ToolContext) {
  return tool({
    description:
      "Create or update a property listing in the real estate workspace. This is a write action and always requires user approval. Keep the listing in draft unless the user explicitly supplies another status.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      id: z.string().trim().min(1).max(180).optional(),
      title: z.string().trim().min(1).max(220),
      propertyType: z.string().trim().min(1).max(120),
      listingType: z.enum(["sale", "rent"]),
      status: propertyStatusSchema.optional().default("draft"),
      price: z.number().nonnegative(),
      currency: z.string().trim().length(3),
      addressLine: z.string().trim().min(1).max(300),
      city: z.string().trim().min(1).max(120),
      region: z.string().trim().max(120).nullable().optional(),
      country: z.string().trim().min(1).max(120),
      postalCode: z.string().trim().max(40).nullable().optional(),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
      bedrooms: z.number().nonnegative().nullable().optional(),
      bathrooms: z.number().nonnegative().nullable().optional(),
      area: z.number().positive().nullable().optional(),
      areaUnit: z.enum(["sqft", "sqm"]).nullable().optional(),
      amenities: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
      description: z.string().trim().max(10000).nullable().optional(),
      primaryImageUrl: z.string().url().max(2000).nullable().optional(),
      availableFrom: z.string().trim().nullable().optional(),
      assignedToUserId: z.string().trim().max(180).nullable().optional(),
      sourceSystem: z.enum(["manual", "csv", "api", "connector"]).optional(),
      externalId: z.string().trim().max(300).nullable().optional(),
    }),
    execute: async ({ workspaceId, ...input }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const result = await saveRealEstateProperty(ctx.adminDb, resolved.scope, input);
      await writeAuditEvent({
        userId: ctx.userId,
        category: "real_estate",
        action: result.created ? "create_property" : "update_property",
        resourceId: result.property.id,
        metadata: { workspaceId: resolved.scope.workspaceId },
        severity: "medium",
      });
      return {
        kind: "real-estate-record-saved",
        ok: true,
        recordType: "property",
        created: result.created,
        workspace: { id: resolved.scope.workspaceId, name: resolved.scope.name },
        record: {
          id: result.property.id,
          title: result.property.title,
          subtitle: `${result.property.listing_type} · ${result.property.status}`,
        },
        message: result.created ? "Property created." : "Property updated.",
      };
    },
  });
}

export function linkRealEstateGmailThread(ctx: ToolContext) {
  return tool({
    description:
      "Link a Gmail thread to a real estate contact, property, viewing, deal, or transaction. This changes workspace data and requires user approval.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      threadId: z.string().trim().min(1).max(300),
      contactId: z.string().trim().max(180).nullable().optional(),
      propertyId: z.string().trim().max(180).nullable().optional(),
      viewingId: z.string().trim().max(180).nullable().optional(),
      dealId: z.string().trim().max(180).nullable().optional(),
      transactionId: z.string().trim().max(180).nullable().optional(),
    }),
    execute: async ({ workspaceId, threadId, ...links }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const result = await linkRealEstateConversation(ctx.adminDb, resolved.scope, {
        externalThreadId: threadId,
        ...links,
      });
      await writeAuditEvent({
        userId: ctx.userId,
        category: "real_estate",
        action: "link_gmail_thread",
        resourceId: result.link.id,
        metadata: {
          workspaceId: resolved.scope.workspaceId,
          threadId,
          contactId: result.link.contact_id,
          propertyId: result.link.property_id,
        },
        severity: "medium",
      });
      return {
        kind: "real-estate-record-saved",
        ok: true,
        recordType: "conversation_link",
        created: result.created,
        workspace: { id: resolved.scope.workspaceId, name: resolved.scope.name },
        record: {
          id: result.link.id,
          title: "Gmail conversation linked",
          subtitle: `Thread ${result.link.external_thread_id}`,
        },
        message: "The Gmail thread is now linked to the selected real estate records.",
      };
    },
  });
}

export function proposeRealEstateViewing(ctx: ToolContext) {
  return tool({
    description:
      "Create a proposed property viewing after the user confirms the contact, property, date, time, timezone, and location. This writes a proposed viewing and requires approval; it does not create a calendar event or notify attendees yet.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      contactId: z.string().trim().min(1).max(180),
      propertyId: z.string().trim().min(1).max(180),
      startAt: z.string().trim().min(1),
      endAt: z.string().trim().min(1),
      timezone: z.string().trim().min(1).max(100),
      location: z.string().trim().max(300).nullable().optional(),
      notes: z.string().trim().max(3000).nullable().optional(),
      assignedToUserId: z.string().trim().max(180).nullable().optional(),
    }),
    execute: async ({ workspaceId, ...input }) => {
      const start = new Date(input.startAt).getTime();
      const end = new Date(input.endAt).getTime();
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        return {
          kind: "real-estate-viewing",
          ok: false,
          message: "The viewing needs valid start and end times, with the end after the start.",
        };
      }

      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const result = await createRealEstateViewing(ctx.adminDb, resolved.scope, input);
      await writeAuditEvent({
        userId: ctx.userId,
        category: "real_estate",
        action: "propose_viewing",
        resourceId: result.viewing.id,
        metadata: {
          workspaceId: resolved.scope.workspaceId,
          contactId: result.contact.id,
          propertyId: result.property.id,
          startAt: input.startAt,
        },
        severity: "medium",
      });
      return {
        kind: "real-estate-viewing",
        ok: true,
        created: result.created,
        workspace: { id: resolved.scope.workspaceId, name: resolved.scope.name },
        viewing: {
          id: result.viewing.id,
          status: result.viewing.status,
          startAt: result.viewing.start_at,
          endAt: result.viewing.end_at,
          timezone: result.viewing.timezone,
          location: result.viewing.location,
          contact: {
            id: result.contact.id,
            fullName: result.contact.full_name,
          },
          property: serializeProperty(result.property),
        },
        message:
          "Viewing proposal saved. Calendar creation and attendee notification still require a separate confirmed action.",
      };
    },
  });
}

export function getRealEstateInquirySuggestions(ctx: ToolContext) {
  return tool({
    description:
      "Review automatic Gmail real estate inquiry detections and suggested contact/property links. This is read-only: never accept, dismiss, create a contact, or link a thread without a separate approved action.",
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      limit: z.number().int().min(1).max(50).optional().default(20),
    }),
    execute: async ({ workspaceId, limit }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;

      const [suggestionsResult, contactsResult, propertiesResult] =
        await Promise.all([
          listRealEstateInquirySuggestions(ctx.adminDb, resolved.scope, "pending"),
          listRealEstateContacts(ctx.adminDb, resolved.scope),
          listRealEstateProperties(ctx.adminDb, resolved.scope),
        ]);
      const contacts = new Map(
        contactsResult.records.map((contact) => [contact.id, contact])
      );
      const properties = new Map(
        propertiesResult.records.map((property) => [property.id, property])
      );
      const suggestions = suggestionsResult.records
        .slice(0, limit)
        .map((suggestion) =>
          serializeInquirySuggestion(suggestion, contacts, properties)
        );

      return {
        kind: "real-estate-inquiry-suggestions",
        ok: true,
        workspace: { id: resolved.scope.workspaceId, name: resolved.scope.name },
        suggestions,
        pendingCount: suggestionsResult.records.length,
        dataLimitReached:
          suggestionsResult.truncated ||
          contactsResult.truncated ||
          propertiesResult.truncated,
        message:
          suggestions.length > 0
            ? "Review each detection before accepting its contact and property links."
            : "No pending Gmail real estate inquiry suggestions were found.",
      };
    },
  });
}

export function acceptRealEstateInquirySuggestionTool(ctx: ToolContext) {
  return tool({
    description:
      "Accept one reviewed Gmail inquiry suggestion. This can create the proposed contact and links the Gmail thread to the suggested contact/property, so it always requires user approval.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      suggestionId: z.string().trim().min(1).max(180),
    }),
    execute: async ({ workspaceId, suggestionId }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;

      const result = await acceptRealEstateInquirySuggestion(
        ctx.adminDb,
        resolved.scope,
        suggestionId
      );
      await writeAuditEvent({
        userId: ctx.userId,
        category: "real_estate",
        action: "accept_gmail_inquiry_suggestion",
        resourceId: result.suggestion.id,
        metadata: {
          workspaceId: resolved.scope.workspaceId,
          threadId: result.suggestion.external_thread_id,
          contactId: result.contact.id,
          propertyId: result.property?.id || null,
          contactCreated: result.contactCreated,
        },
        severity: "medium",
      });

      return {
        kind: "real-estate-inquiry-review",
        ok: true,
        outcome: "accepted",
        workspace: { id: resolved.scope.workspaceId, name: resolved.scope.name },
        suggestionId: result.suggestion.id,
        threadId: result.suggestion.external_thread_id,
        contact: {
          id: result.contact.id,
          fullName: result.contact.full_name,
          email: result.contact.normalized_email,
          created: result.contactCreated,
        },
        property: result.property ? serializeProperty(result.property) : null,
        message: result.contactCreated
          ? "Suggestion accepted. The contact was created and the Gmail conversation was linked."
          : "Suggestion accepted. The Gmail conversation was linked to the existing contact.",
      };
    },
  });
}

export function dismissRealEstateInquirySuggestionTool(ctx: ToolContext) {
  return tool({
    description:
      "Dismiss one reviewed Gmail real estate inquiry suggestion without changing contacts, properties, or conversation links. This workspace mutation requires approval.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      suggestionId: z.string().trim().min(1).max(180),
    }),
    execute: async ({ workspaceId, suggestionId }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const suggestion = await dismissRealEstateInquirySuggestion(
        ctx.adminDb,
        resolved.scope,
        suggestionId
      );
      await writeAuditEvent({
        userId: ctx.userId,
        category: "real_estate",
        action: "dismiss_gmail_inquiry_suggestion",
        resourceId: suggestion.id,
        metadata: {
          workspaceId: resolved.scope.workspaceId,
          threadId: suggestion.external_thread_id,
        },
        severity: "low",
      });
      return {
        kind: "real-estate-inquiry-review",
        ok: true,
        outcome: "dismissed",
        suggestionId: suggestion.id,
        threadId: suggestion.external_thread_id,
        message:
          "Suggestion dismissed. No contact, property, or Gmail conversation link was changed.",
      };
    },
  });
}

export function reviewRealEstateViewingConfirmation(ctx: ToolContext) {
  return tool({
    description:
      "Review a proposed real estate viewing before confirmation. Checks the current Google Calendar for conflicts and verifies whether the client has an email address. This does not create an event or notify anyone.",
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      viewingId: z.string().trim().min(1).max(180),
      notifyClient: z.boolean().optional().default(true),
    }),
    execute: async ({ workspaceId, viewingId, notifyClient }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const context = await loadViewingContext(ctx, resolved.scope, viewingId);
      if (!context) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message:
            "The viewing, contact, or property is no longer available in this workspace.",
        };
      }

      const { viewing, contact, property } = context;
      if (viewing.status === "scheduled" && viewing.calendar_event_id) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: true,
          ready: false,
          alreadyScheduled: true,
          viewing: {
            id: viewing.id,
            status: viewing.status,
            startAt: viewing.start_at,
            endAt: viewing.end_at,
            location: viewing.location,
            calendarEventId: viewing.calendar_event_id,
            calendarHtmlLink: viewing.calendar_html_link,
            notificationStatus: viewing.client_notification_status,
            contact: { id: contact.id, fullName: contact.full_name },
            property: serializeProperty(property),
          },
          conflicts: [],
          message: "This viewing is already scheduled on Google Calendar.",
        };
      }
      if (viewing.status !== "proposed") {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message: `A ${viewing.status} viewing cannot be scheduled.`,
        };
      }

      try {
        const eventId = buildRealEstateCalendarEventId(viewing.id);
        const calendar = await listCalendarEvents({
          userId: ctx.userId,
          timeMin: String(viewing.start_at),
          timeMax: String(viewing.end_at),
          maxResults: 100,
          requireCalendarIntegration: true,
        });
        const conflicts = findRealEstateViewingConflicts({
          events: Array.isArray(calendar.items) ? calendar.items : [],
          startAt: String(viewing.start_at),
          endAt: String(viewing.end_at),
          ignoreEventIds: [eventId],
        });
        const clientEmail = getRealEstateViewingClientEmail(contact);
        const notificationReady = !notifyClient || Boolean(clientEmail);

        return {
          kind: "real-estate-viewing-confirmation",
          ok: true,
          ready: conflicts.length === 0 && notificationReady,
          alreadyScheduled: false,
          viewing: {
            id: viewing.id,
            status: viewing.status,
            startAt: viewing.start_at,
            endAt: viewing.end_at,
            timezone: viewing.timezone,
            location: viewing.location,
            contact: {
              id: contact.id,
              fullName: contact.full_name,
              email: clientEmail,
            },
            property: serializeProperty(property),
          },
          conflicts,
          notification: {
            requested: notifyClient,
            ready: notificationReady,
            channel: "google_calendar_invite",
            recipient: clientEmail,
          },
          message:
            conflicts.length > 0
              ? "Calendar conflicts were found. Choose another time or explicitly approve a conflict override."
              : !notificationReady
                ? "Add an email address to the contact or confirm without a client invitation."
                : "The viewing is ready for approval-gated Google Calendar confirmation.",
        };
      } catch (error) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message:
            error instanceof Error
              ? error.message
              : "Google Calendar availability could not be checked.",
        };
      }
    },
  });
}

export function confirmRealEstateViewing(ctx: ToolContext) {
  return tool({
    description:
      "Confirm a proposed real estate viewing on the connected Google Calendar. Re-checks conflicts, creates one idempotent calendar event, and optionally requests a Google Calendar email invitation to the client. This external action always requires explicit user approval.",
    needsApproval: true,
    inputSchema: z.object({
      workspaceId: workspaceIdSchema,
      viewingId: z.string().trim().min(1).max(180),
      notifyClient: z.boolean().optional().default(true),
      allowConflict: z
        .boolean()
        .optional()
        .default(false)
        .describe(
          "Keep false unless the user explicitly confirms scheduling despite listed conflicts."
        ),
    }),
    execute: async ({ workspaceId, viewingId, notifyClient, allowConflict }) => {
      const resolved = await resolveScope(ctx, workspaceId);
      if (!resolved.ok) return resolved.result;
      const context = await loadViewingContext(ctx, resolved.scope, viewingId);
      if (!context) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message:
            "The viewing, contact, or property is no longer available in this workspace.",
        };
      }

      const { viewing, contact, property } = context;
      if (viewing.status === "scheduled" && viewing.calendar_event_id) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: true,
          confirmed: true,
          alreadyScheduled: true,
          viewing: {
            id: viewing.id,
            status: viewing.status,
            startAt: viewing.start_at,
            endAt: viewing.end_at,
            location: viewing.location,
            calendarEventId: viewing.calendar_event_id,
            calendarHtmlLink: viewing.calendar_html_link,
            notificationStatus: viewing.client_notification_status,
            contact: { id: contact.id, fullName: contact.full_name },
            property: serializeProperty(property),
          },
          conflicts: [],
          message: "This viewing was already confirmed; no duplicate event was created.",
        };
      }
      if (viewing.status !== "proposed") {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message: `A ${viewing.status} viewing cannot be scheduled.`,
        };
      }

      const clientEmail = getRealEstateViewingClientEmail(contact);
      if (notifyClient && !clientEmail) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message:
            "The contact needs an email address before Google Calendar can send an invitation.",
        };
      }

      const eventId = buildRealEstateCalendarEventId(viewing.id);
      let conflicts: ReturnType<typeof findRealEstateViewingConflicts> = [];
      try {
        const calendar = await listCalendarEvents({
          userId: ctx.userId,
          timeMin: String(viewing.start_at),
          timeMax: String(viewing.end_at),
          maxResults: 100,
          requireCalendarIntegration: true,
        });
        conflicts = findRealEstateViewingConflicts({
          events: Array.isArray(calendar.items) ? calendar.items : [],
          startAt: String(viewing.start_at),
          endAt: String(viewing.end_at),
          ignoreEventIds: [eventId],
        });
      } catch (error) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message:
            error instanceof Error
              ? error.message
              : "Google Calendar availability could not be checked.",
        };
      }

      if (conflicts.length > 0 && !allowConflict) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: true,
          confirmed: false,
          ready: false,
          conflicts,
          viewing: {
            id: viewing.id,
            status: viewing.status,
            startAt: viewing.start_at,
            endAt: viewing.end_at,
            location: viewing.location,
            contact: { id: contact.id, fullName: contact.full_name, email: clientEmail },
            property: serializeProperty(property),
          },
          message:
            "Confirmation stopped because the calendar changed and now has a conflict. Review it before allowing an override.",
        };
      }

      const event = buildRealEstateViewingCalendarEvent({
        viewing,
        contact,
        property,
        notifyClient,
      });
      const started = await beginRealEstateViewingCalendarSync(
        ctx.adminDb,
        resolved.scope,
        { viewingId: viewing.id, calendarEventId: eventId, notifyClient }
      );
      if (started.alreadyScheduled) {
        return {
          kind: "real-estate-viewing-confirmation",
          ok: true,
          confirmed: true,
          alreadyScheduled: true,
          viewing: {
            id: started.viewing.id,
            status: started.viewing.status,
            calendarEventId: started.viewing.calendar_event_id,
            calendarHtmlLink: started.viewing.calendar_html_link,
            notificationStatus: started.viewing.client_notification_status,
          },
          conflicts,
          message: "This viewing was already confirmed; no duplicate event was created.",
        };
      }

      try {
        const calendarEvent = await createGoogleCalendarEvent({
          userId: ctx.userId,
          event,
          sendUpdates: notifyClient ? "all" : "none",
          requireCalendarIntegration: true,
        });
        const returnedEventId =
          typeof calendarEvent.id === "string" ? calendarEvent.id : eventId;
        const calendarHtmlLink =
          typeof calendarEvent.htmlLink === "string" ? calendarEvent.htmlLink : null;
        const completed = await completeRealEstateViewingCalendarSync(
          ctx.adminDb,
          resolved.scope,
          {
            viewingId: viewing.id,
            calendarEventId: returnedEventId,
            calendarHtmlLink,
            notifyClient,
            confirmedByUserId: ctx.userId,
          }
        );
        await writeAuditEvent({
          userId: ctx.userId,
          category: "real_estate",
          action: "confirm_viewing_on_google_calendar",
          resourceId: viewing.id,
          metadata: {
            workspaceId: resolved.scope.workspaceId,
            calendarEventId: returnedEventId,
            notifyClient,
            conflictOverride: conflicts.length > 0 && allowConflict,
            conflictCount: conflicts.length,
          },
          severity: "high",
        });

        return {
          kind: "real-estate-viewing-confirmation",
          ok: true,
          confirmed: true,
          alreadyScheduled: false,
          viewing: {
            id: completed.id,
            status: completed.status,
            startAt: completed.start_at,
            endAt: completed.end_at,
            timezone: completed.timezone,
            location: completed.location,
            calendarEventId: completed.calendar_event_id,
            calendarHtmlLink: completed.calendar_html_link,
            notificationStatus: completed.client_notification_status,
            contact: {
              id: contact.id,
              fullName: contact.full_name,
              email: clientEmail,
            },
            property: serializeProperty(property),
          },
          conflicts,
          message: notifyClient
            ? "Viewing confirmed on Google Calendar. Google Calendar accepted the request to email the client invitation."
            : "Viewing confirmed on Google Calendar without a client invitation.",
        };
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Google Calendar creation failed.";
        try {
          await failRealEstateViewingCalendarSync(ctx.adminDb, resolved.scope, {
            viewingId: viewing.id,
            notifyClient,
            error: message,
          });
        } catch (stateError) {
          log.error("Failed to persist viewing calendar sync failure", stateError);
        }
        await writeAuditEvent({
          userId: ctx.userId,
          category: "real_estate",
          action: "confirm_viewing_on_google_calendar_failed",
          resourceId: viewing.id,
          metadata: {
            workspaceId: resolved.scope.workspaceId,
            notifyClient,
            error: message.slice(0, 300),
          },
          severity: "high",
        });
        return {
          kind: "real-estate-viewing-confirmation",
          ok: false,
          message,
        };
      }
    },
  });
}
