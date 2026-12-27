import assert from "node:assert/strict";
import test from "node:test";

import {
  buildServiceSetupDraft,
  deriveListingPricingFromService,
  extractSetupJson,
  generateServiceGuide,
  MAX_SETUP_RESULT_CHARS,
  parseServiceDefinitionJson,
  parseServiceSetupResult,
  serializeServiceDefinition,
} from "./setup-import";
import {
  serviceDefinitionFromPackage,
  serviceSetupPackageSchema,
  type ServiceDefinition,
} from "./setup-package";
import { SERVICE_SETUP_EXAMPLE_PACKAGE } from "./setup-prompt";

const API_KEY = "rk_live_4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e";
const SIGNING_SECRET = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

function packageJson(overrides: Record<string, unknown> = {}) {
  const pkg = {
    ...JSON.parse(JSON.stringify(SERVICE_SETUP_EXAMPLE_PACKAGE)),
    credentials: { apiKey: API_KEY, signingSecret: SIGNING_SECRET },
    ...overrides,
  };
  return JSON.stringify(pkg, null, 2);
}

function definition(): ServiceDefinition {
  return serviceDefinitionFromPackage(serviceSetupPackageSchema.parse(JSON.parse(packageJson())));
}

test("finds the package inside a fenced block surrounded by prose", () => {
  const reply = [
    "Done! I added POST /rearvy, ran 48 tests, and deployed.",
    "",
    "```json",
    packageJson(),
    "```",
    "",
    "Paste this into Rearvy. Do not commit it.",
  ].join("\n");

  const result = parseServiceSetupResult(reply);
  assert.equal(result.ok, true, result.ok ? "" : result.errors.join("\n"));
  if (result.ok) {
    assert.equal(result.pkg.listing.name, "Acme Docs");
    assert.equal(result.pkg.credentials.apiKey, API_KEY);
    assert.deepEqual(result.readiness, []);
  }
});

test("prefers the fenced block that carries the package over other JSON", () => {
  const reply = ["```json", '{"tests": 48}', "```", "```json", packageJson(), "```"].join("\n");
  const extracted = extractSetupJson(reply);
  assert.equal(extracted.ok, true);
  assert.equal(
    extracted.ok && (extracted.value as { format?: string }).format,
    "rearvy.service-setup"
  );
});

test("accepts bare JSON and JSON embedded in prose without fences", () => {
  assert.equal(parseServiceSetupResult(packageJson()).ok, true);
  assert.equal(parseServiceSetupResult(`Here it is: ${packageJson()} — good luck.`).ok, true);
});

test("explains malformed, foreign, and oversized pastes", () => {
  const truncated = parseServiceSetupResult(packageJson().slice(0, 400));
  assert.equal(truncated.ok, false);
  assert.match(truncated.ok ? "" : truncated.errors[0], /incomplete or malformed/);

  const foreign = parseServiceSetupResult('{"name": "something else"}');
  assert.equal(foreign.ok, false);
  assert.match(foreign.ok ? "" : foreign.errors[0], /not a Rearvy setup package/);

  const oversized = extractSetupJson("x".repeat(MAX_SETUP_RESULT_CHARS + 1));
  assert.equal(oversized.ok, false);

  assert.equal(parseServiceSetupResult("   ").ok, false);
});

test("names the supported version when a package is from another version", () => {
  const result = parseServiceSetupResult(packageJson({ version: "2.0" }));
  assert.equal(result.ok, false);
  assert.match(result.ok ? "" : result.errors[0], /version "2.0".*reads version 1\.0/);
});

test("reports schema problems with their path", () => {
  const result = parseServiceSetupResult(
    packageJson({ branding: { logoUrl: "http://acme.example/logo.png" } })
  );
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((line) => line.startsWith("branding.logoUrl:")));
});

test("builds a draft whose routing note and public guide come from the contract", () => {
  const parsed = parseServiceSetupResult(packageJson());
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const draft = buildServiceSetupDraft(parsed.pkg);
  assert.equal(draft.connection.endpointUrl, "https://api.acme.example/rearvy");
  assert.equal(draft.credentials.signingSecret, SIGNING_SECRET);
  assert.match(draft.agentPrompt, /Acme Docs/);
  assert.ok(draft.agentPrompt.length >= 20);
  assert.ok(draft.guide.length >= 40);

  // The public guide documents the contract and never leaks the connection.
  assert.match(draft.guide, /Summarize document/);
  assert.match(draft.guide, /\| Tool \| Free \| Pro \|/);
  assert.doesNotMatch(draft.guide, /api\.acme\.example/);
  assert.doesNotMatch(draft.guide, new RegExp(API_KEY));
  assert.doesNotMatch(JSON.stringify(draft.definition), new RegExp(`${API_KEY}|${SIGNING_SECRET}`));
});

test("the editable definition round-trips and still validates", () => {
  const original = definition();
  const reparsed = parseServiceDefinitionJson(serializeServiceDefinition(original));
  assert.equal(reparsed.ok, true);
  assert.deepEqual(reparsed.ok && reparsed.definition, original);

  const broken = parseServiceDefinitionJson('{"tools": []}');
  assert.equal(broken.ok, false);
  assert.equal(parseServiceDefinitionJson("not json").ok, false);
});

test("the guide escapes table cells so a plan name cannot break the table", () => {
  const value = definition();
  value.plans[1] = { ...value.plans[1], name: "Pro | Team" };
  assert.match(generateServiceGuide(value), /Pro \\\| Team/);
});

test("derives a freemium headline from the cheapest known monthly plan", () => {
  assert.deepEqual(deriveListingPricingFromService(definition()), {
    pricingModel: "freemium",
    priceAmount: 12,
    priceCurrency: "USD",
    priceNote: null,
    billingPeriod: "monthly",
  });
});

test("a service with no charges anywhere is free", () => {
  const value = definition();
  value.plans = [value.plans[0]];
  value.toolPricing = [value.toolPricing[0]];
  assert.equal(deriveListingPricingFromService(value).pricingModel, "free");
});

test("an undecided price is never headlined as free", () => {
  const value = definition();
  value.plans = [value.plans[0]];
  value.toolPricing = [
    { ...value.toolPricing[0], access: "unknown", cost: { type: "unknown" } },
  ];
  const derived = deriveListingPricingFromService(value);
  assert.notEqual(derived.pricingModel, "free");
  assert.equal(derived.priceAmount, null);
  assert.equal(derived.priceNote, "Pricing to be confirmed");
});

test("a paid-only service with a yearly plan is a yearly subscription", () => {
  const value = definition();
  value.plans = [
    {
      ...value.plans[1],
      price: { status: "known", amount: 99, currency: "USD", period: "year" },
    },
  ];
  value.toolPricing = [{ ...value.toolPricing[1] }];
  assert.deepEqual(deriveListingPricingFromService(value), {
    pricingModel: "subscription",
    priceAmount: 99,
    priceCurrency: "USD",
    priceNote: null,
    billingPeriod: "yearly",
  });
});

test("credit-only pricing without a plan price reads as pay per use", () => {
  const value = definition();
  value.plans = [value.plans[0]];
  value.toolPricing = [
    {
      ...value.toolPricing[0],
      access: "credits",
      cost: { type: "fixed", credits: 2 },
      allowance: null,
    },
  ];
  const derived = deriveListingPricingFromService(value);
  assert.equal(derived.pricingModel, "paid");
  assert.equal(derived.priceNote, "Pay per use");
});
