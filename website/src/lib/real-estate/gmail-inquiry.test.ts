import assert from "node:assert/strict";
import test from "node:test";

import type {
  RealEstateContact,
  RealEstateInquirySuggestion,
  RealEstateProperty,
} from "@/lib/firebase/schema";
import {
  decideGmailInquirySuggestionWrite,
  detectGmailRealEstateInquiry,
  parseGmailSender,
  type GmailInquiryMessage,
} from "./gmail-inquiry";

const contact: RealEstateContact = {
  id: "contact-1",
  workspace_id: "org:test",
  org_id: "test",
  owner_user_id: "user-1",
  created_by_user_id: "user-1",
  assigned_to_user_id: "user-1",
  full_name: "Sarah Khan",
  normalized_name: "sarah khan",
  emails: ["sarah@example.com"],
  normalized_email: "sarah@example.com",
  phones: [],
  roles: ["buyer"],
  lead_stage: "active",
  lead_source: "referral",
  consent_status: "unknown",
  requirements: {
    transaction_type: "buy",
    property_types: [],
    locations: [],
    currency: null,
    min_price: null,
    max_price: null,
    min_bedrooms: null,
    min_bathrooms: null,
    required_amenities: [],
    move_by: null,
  },
  notes: null,
  last_contact_at: null,
  next_follow_up_at: null,
  source_system: "manual",
  external_id: null,
  version: 1,
  created_at: "2026-08-20T10:00:00.000Z",
  updated_at: "2026-08-20T10:00:00.000Z",
  deleted_at: null,
};

const property: RealEstateProperty = {
  id: "property-1",
  workspace_id: "org:test",
  org_id: "test",
  owner_user_id: "user-1",
  created_by_user_id: "user-1",
  assigned_to_user_id: "user-1",
  title: "Marina Heights 8B",
  normalized_title: "marina heights 8b",
  property_type: "apartment",
  listing_type: "sale",
  status: "active",
  price: 9_000_000,
  currency: "INR",
  address_line: "8 Marina Road",
  city: "Mumbai",
  region: "Maharashtra",
  country: "India",
  postal_code: "400001",
  latitude: null,
  longitude: null,
  bedrooms: 2,
  bathrooms: 2,
  area: null,
  area_unit: null,
  amenities: [],
  description: null,
  primary_image_url: null,
  available_from: null,
  source_system: "manual",
  external_id: null,
  version: 1,
  created_at: "2026-08-20T10:00:00.000Z",
  updated_at: "2026-08-20T10:00:00.000Z",
  deleted_at: null,
};

function message(overrides: Partial<GmailInquiryMessage> = {}): GmailInquiryMessage {
  return {
    integrationId: "gmail-user-1",
    externalThreadId: "thread-1",
    externalMessageId: "message-1",
    from: 'Sarah Khan <sarah@example.com>',
    subject: "Viewing for Marina Heights 8B",
    bodyText: "Can we schedule a viewing this Saturday morning?",
    receivedAt: "2026-08-24T09:00:00.000Z",
    ...overrides,
  };
}

test("detects a viewing inquiry and links exact existing entities", () => {
  const detection = detectGmailRealEstateInquiry({
    message: message(),
    contacts: [contact],
    properties: [property],
  });

  assert.ok(detection);
  assert.equal(detection.inquiryType, "viewing_request");
  assert.equal(detection.contactId, contact.id);
  assert.equal(detection.propertyId, property.id);
  assert.equal(detection.proposedContact, null);
  assert.ok(detection.confidence >= 0.8);
});

test("proposes a new tenant contact without creating it", () => {
  const detection = detectGmailRealEstateInquiry({
    message: message({
      from: "arun.patel92@example.com",
      subject: "Rental apartment inquiry",
      bodyText: "I am looking to rent a two bedroom apartment next month.",
    }),
    contacts: [],
    properties: [],
  });

  assert.ok(detection);
  assert.equal(detection.inquiryType, "tenant_inquiry");
  assert.equal(detection.contactId, null);
  assert.deepEqual(detection.proposedContact, {
    full_name: "Arun Patel",
    email: "arun.patel92@example.com",
    roles: ["tenant"],
  });
});

test("suppresses rent-related operational mail without inquiry intent", () => {
  const detection = detectGmailRealEstateInquiry({
    message: message({
      from: "billing@example.com",
      subject: "Monthly rent invoice",
      bodyText: "Invoice 1004 is attached. Payment was received.",
    }),
    contacts: [],
    properties: [],
  });

  assert.equal(detection, null);
});

test("parses quoted Gmail display names and normalizes the address", () => {
  assert.deepEqual(parseGmailSender('"ALEX DOE" <Alex.Doe@Example.COM>'), {
    senderEmail: "alex.doe@example.com",
    senderName: "ALEX DOE",
    proposedName: "ALEX DOE",
  });
});

test("keeps Gmail suggestion writes idempotent and never reopens accepted links", () => {
  const base = {
    external_message_id: "message-1",
    status: "pending",
  } as RealEstateInquirySuggestion;

  assert.equal(
    decideGmailInquirySuggestionWrite({ current: null, externalMessageId: "message-1" }),
    "create"
  );
  assert.equal(
    decideGmailInquirySuggestionWrite({ current: base, externalMessageId: "message-1" }),
    "skip"
  );
  assert.equal(
    decideGmailInquirySuggestionWrite({ current: base, externalMessageId: "message-2" }),
    "update"
  );
  assert.equal(
    decideGmailInquirySuggestionWrite({
      current: { ...base, status: "dismissed" },
      externalMessageId: "message-2",
    }),
    "reopen"
  );
  assert.equal(
    decideGmailInquirySuggestionWrite({
      current: { ...base, status: "accepted" },
      externalMessageId: "message-2",
    }),
    "skip"
  );
});
