import assert from "node:assert/strict";
import test from "node:test";

import type { BusinessListingRecord } from "@/lib/firebase/schema";
import {
  buildRearvyKnowledge,
  renderKnowledgeText,
  toKnowledgeBusiness,
} from "./knowledge-source";
import { FEATURE_GUIDES, GETTING_STARTED, GUIDE_FAQS, PRODUCT_UPDATES } from "./product-docs";
import { CONTACT_EMAIL } from "@/lib/utils/constants";

const LISTING: Omit<BusinessListingRecord, "id"> = {
  owner_user_id: "publisher-1",
  name: "Cliping Studio",
  kind: "app",
  url: "https://cliping.com",
  category: "Video editing",
  description: "Turns a long video into captioned vertical clips.",
  pricing_model: "subscription",
  price_amount: 5,
  price_currency: "USD",
  price_note: null,
  access_policy: {
    billing_period: "monthly",
    included_credits: 500,
    rate_limit_per_minute: 20,
    rate_limit_per_day: null,
  },
  integration: {
    endpoint_url: "https://api.cliping.com/rearvy/requests",
    auth_header: "Authorization",
    auth_scheme: "Bearer",
    api_key_enc: "cipher-text-that-must-never-be-published",
    api_key_iv: "iv-value",
    agent_prompt: "Internal routing note that must never be published.",
    guide: "## Tools\n\n- clip.create takes a source URL and returns clip URLs.",
  },
  connector_id: null,
  status: "published",
  created_at: "2026-09-01T00:00:00.000Z",
  updated_at: "2026-09-01T00:00:00.000Z",
};

test("publishes the guide but never the endpoint, key, or agent prompt", () => {
  const business = toKnowledgeBusiness(LISTING);
  const serialized = JSON.stringify(business);

  assert.equal(business.guide.includes("clip.create"), true);
  assert.equal(serialized.includes("api.cliping.com/rearvy"), false);
  assert.equal(serialized.includes("cipher-text-that-must-never-be-published"), false);
  assert.equal(serialized.includes("Internal routing note"), false);
  assert.equal(serialized.includes("Authorization"), false);
});

test("carries the price, allowance, and whether Rearvy can call the business", () => {
  const business = toKnowledgeBusiness(LISTING);

  assert.equal(business.price, "USD 5 / month");
  assert.equal(business.access, "500 credits / month · 20/min");
  assert.equal(business.callable, true);
  assert.equal(business.kind, "App");
});

test("a listing with no endpoint is published as not callable", () => {
  const business = toKnowledgeBusiness({ ...LISTING, integration: null });

  assert.equal(business.callable, false);
  assert.equal(business.guide, "");
});

test("the rendered document states what Rearvy is and how a request reaches a business", () => {
  const knowledge = buildRearvyKnowledge(
    "https://www.rearvy.com",
    [toKnowledgeBusiness(LISTING)],
    "2026-09-20T00:00:00.000Z"
  );
  const text = renderKnowledgeText(knowledge);

  assert.equal(text.startsWith("# Rearvy"), true);
  assert.equal(text.includes("## What Rearvy is"), true);
  assert.equal(text.includes("## How a request reaches a business"), true);
  assert.equal(text.includes("## How a business lists itself on Rearvy"), true);
  assert.equal(text.includes("## What a business can charge"), true);
  assert.equal(text.includes("### Cliping Studio"), true);
  assert.equal(text.includes("USD 5 / month"), true);
  assert.equal(text.includes("clip.create"), true);
  assert.equal(text.includes("https://www.rearvy.com/apps"), true);
});

test("the rendered document leaks no operational configuration", () => {
  const knowledge = buildRearvyKnowledge("https://www.rearvy.com", [
    toKnowledgeBusiness(LISTING),
  ]);
  const text = renderKnowledgeText(knowledge);

  assert.equal(text.includes("cipher-text-that-must-never-be-published"), false);
  assert.equal(text.includes("Internal routing note"), false);
  assert.equal(text.includes("api.cliping.com/rearvy/requests"), false);
});

test("an empty catalogue still renders a usable document", () => {
  const text = renderKnowledgeText(buildRearvyKnowledge("https://www.rearvy.com", []));

  assert.equal(text.includes("No business listings have been published yet"), true);
  assert.equal(text.includes("## What Rearvy is"), true);
});

test("public JSON and text include the same guide and updates without requiring listings", () => {
  const origin = "https://www.rearvy.com";
  const knowledge = buildRearvyKnowledge(origin, []);
  const text = renderKnowledgeText(knowledge);

  assert.deepEqual(knowledge.productGuide.features, FEATURE_GUIDES);
  assert.deepEqual(knowledge.productGuide.gettingStarted, GETTING_STARTED);
  assert.deepEqual(knowledge.productGuide.questions, GUIDE_FAQS);
  assert.deepEqual(knowledge.updates, PRODUCT_UPDATES);
  // The public guide and updates pages were removed, so the knowledge text must not link to them.
  assert.doesNotMatch(text, /\/features|\/updates/);
  for (const feature of FEATURE_GUIDES) {
    assert.ok(text.includes(feature.summary));
    assert.ok(text.includes(feature.availability));
    for (const step of feature.steps) assert.ok(text.includes(step));
  }
  for (const update of PRODUCT_UPDATES) {
    for (const change of update.changes) assert.ok(text.includes(change));
  }
});

test("public knowledge describes built-in work and enterprise-only access separately from listings", () => {
  const knowledge = buildRearvyKnowledge("https://www.rearvy.com", []);
  const text = renderKnowledgeText(knowledge);

  assert.equal(knowledge.tagline, "The AI For Your Best Work");
  assert.match(knowledge.whatItIs.join(" "), /built-in capabilities/);
  assert.match(knowledge.whatItIs.join(" "), /desktop runtime and permissions/);
  assert.doesNotMatch(text, /does not run a business's software itself|vibe.business platform/i);
  assert.match(text, /## Rearvy plans and availability/);
  assert.match(text, /Rearvy is enterprise only/);
  assert.ok(text.includes(CONTACT_EMAIL));
  assert.doesNotMatch(text, /Rearvy Free|Rearvy Pro|per month/);
  assert.match(knowledge.workspaceTerms.join(" "), /fair-use limits/);
  assert.match(knowledge.workspaceTerms.join(" "), /API credits are managed separately/);
  for (const term of knowledge.workspaceTerms) assert.ok(text.includes(term));
  assert.match(text, /Scheduled work requires an enabled scheduling service/);
  assert.match(text, /Chat microphone input turns recordings into editable text/);
  for (const path of ["/download", "/contact", "/report-issue", "/api/v1/openapi.json"]) {
    assert.ok(text.includes(`https://www.rearvy.com${path}`));
  }
});
