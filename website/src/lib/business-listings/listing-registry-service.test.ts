import assert from "node:assert/strict";
import test, { describe } from "node:test";

import type { BusinessListingRecord } from "@/lib/firebase/schema";
import {
  buildListingRecord,
  buildListingUpdate,
  businessListingInputSchema,
  canonicalJson,
  evaluateListingServiceReadiness,
  listingSubmissionBlockers,
  publicListingRecord,
  resolveListingStatusAfterEdit,
  resolveSigningSecretAction,
  serviceConnectionConfigChanged,
  validateServiceCredentialInput,
  type BusinessListingInput,
} from "./listing-registry";
import { buildServiceSetupDraft, parseServiceSetupResult } from "./setup-import";
import { SERVICE_SETUP_EXAMPLE_PACKAGE } from "./setup-prompt";

const API_KEY = "rk_live_4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e";
const SIGNING_SECRET = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";

function draft() {
  const pkg = { ...JSON.parse(JSON.stringify(SERVICE_SETUP_EXAMPLE_PACKAGE)), credentials: { apiKey: API_KEY, signingSecret: SIGNING_SECRET } };
  const parsed = parseServiceSetupResult(JSON.stringify(pkg));
  assert.equal(parsed.ok, true);
  return buildServiceSetupDraft(parsed.ok ? parsed.pkg : (undefined as never));
}

/** What the dashboard sends after "Paste setup result" and "Save draft". */
function serviceInput(overrides: Partial<Record<string, unknown>> = {}): BusinessListingInput {
  const value = draft();
  return businessListingInputSchema.parse({
    name: value.listing.name,
    kind: value.listing.kind,
    url: value.listing.url,
    category: value.listing.category,
    description: value.listing.description,
    // Whatever the form says, a service's price comes from its plans.
    pricingModel: "free",
    integration: {
      endpointUrl: value.connection.endpointUrl,
      authHeader: value.connection.authHeader,
      authScheme: value.connection.authScheme,
      apiKey: API_KEY,
      signingSecret: SIGNING_SECRET,
      agentPrompt: value.agentPrompt,
      guide: value.guide,
    },
    service: { definition: value.definition, importedAt: "2026-09-25T09:00:00Z" },
    ...overrides,
  });
}

const SECRET = { enc: "cipher", iv: "iv" };
const SALT = { enc: "salt-cipher", iv: "salt-iv" };

function storedService(input = serviceInput()) {
  return buildListingRecord("owner-1", input, SECRET, { signingSecret: SECRET, userRefSalt: SALT });
}

function withPassedCheck(record: Omit<BusinessListingRecord, "id">): Omit<BusinessListingRecord, "id"> {
  return {
    ...record,
    service: {
      ...record.service!,
      connection_check: { status: "passed", checked_at: "2026-09-25T10:00:00Z", errors: [], warnings: [], latency_ms: 40 },
    },
  };
}

describe("service listings", () => {
  test("the headline price is derived from the plans, whatever the form sent", () => {
    const record = storedService();
    assert.equal(record.pricing_model, "freemium");
    assert.equal(record.price_amount, 12);
    assert.equal(record.price_currency, "USD");
    assert.equal(record.access_policy.billing_period, "monthly");
  });

  test("an undecided plan price still saves as a draft", () => {
    const value = draft();
    value.definition.plans[1] = { ...value.definition.plans[1], price: { status: "unknown" } };
    const parsed = businessListingInputSchema.safeParse({
      ...serviceInput(),
      service: { definition: value.definition },
    });
    assert.equal(parsed.success, true, parsed.success ? "" : JSON.stringify(parsed.error.issues));
    const record = buildListingRecord("owner-1", parsed.success ? parsed.data : (undefined as never));
    assert.notEqual(record.pricing_model, "free");
    assert.equal(record.price_amount, null);
  });

  test("a service must be callable over HTTPS", () => {
    const missing = businessListingInputSchema.safeParse({ ...serviceInput(), integration: null });
    assert.equal(missing.success, false);
    const insecure = businessListingInputSchema.safeParse({
      ...serviceInput(),
      integration: { ...serviceInput().integration!, endpointUrl: "http://api.acme.example/rearvy" },
    });
    assert.equal(insecure.success, false);
  });

  test("stores the signing secret and salt encrypted and never returns them", () => {
    const record = storedService();
    assert.equal(record.integration?.signing_secret_enc, "cipher");
    assert.equal(record.service?.user_ref_salt_enc, "salt-cipher");

    const response = publicListingRecord("listing-1", record);
    const serialized = JSON.stringify(response);
    assert.doesNotMatch(serialized, /cipher|salt-iv/);
    assert.equal(response.integration?.has_signing_secret, true);
    assert.equal(response.service?.definition?.tools[0].id, "summarize");
  });

  test("plain Quick Connect listings keep exactly their old shape", () => {
    const plain = businessListingInputSchema.parse({
      name: "Cliping Studio",
      kind: "app",
      url: "https://cliping.com",
      category: "Video editing",
      description: "Turns a long YouTube video into captioned vertical clips ready to schedule.",
      pricingModel: "free",
    });
    const record = buildListingRecord("owner-1", plain);
    assert.equal("service" in record, false);
    assert.deepEqual(listingSubmissionBlockers(record), []);
    assert.equal(publicListingRecord("l", record).service, null);
  });
});

describe("readiness", () => {
  test("a service is not ready until its connection check passes", () => {
    const record = storedService();
    const before = evaluateListingServiceReadiness(record);
    assert.equal(before.ready, false);
    assert.ok(before.issues.some((issue) => issue.code === "connection_unchecked"));

    assert.deepEqual(evaluateListingServiceReadiness(withPassedCheck(record)), { ready: true, issues: [] });
  });

  test("a failed check, missing credentials, or bad health keep it out of review", () => {
    const passed = withPassedCheck(storedService());
    const failed = {
      ...passed,
      service: { ...passed.service!, connection_check: { ...passed.service!.connection_check!, status: "failed" as const } },
    };
    assert.ok(listingSubmissionBlockers(failed).some((line) => /last connection check failed/.test(line)));

    const keyless = { ...passed, integration: { ...passed.integration!, signing_secret_enc: null } };
    assert.ok(evaluateListingServiceReadiness(keyless).issues.some((issue) => issue.code === "credentials_missing"));

    const unhealthy = {
      ...passed,
      service: { ...passed.service!, health: { status: "billing_violation" as const, reason: "Charged too much.", updated_at: "" } },
    };
    assert.ok(listingSubmissionBlockers(unhealthy).includes("Charged too much."));
  });

  test("undecided business terms block review even after a passing check", () => {
    const value = draft();
    value.definition.openQuestions = [{ topic: "Pro", question: "Confirm the Pro price?" }];
    const record = withPassedCheck(storedService(serviceInput({ service: { definition: value.definition } })));
    assert.ok(listingSubmissionBlockers(record).some((line) => /Confirm the Pro price/.test(line)));
  });
});

describe("edits", () => {
  test("rotating credentials or re-running the check is not a content change", () => {
    const published = { ...withPassedCheck(storedService()), status: "published" as const };
    const rotated = buildListingUpdate(serviceInput(), { enc: "new", iv: "new" }, {
      signingSecret: { enc: "new-signing", iv: "new" },
      userRefSalt: SALT,
      connectionCheck: null,
    });
    assert.equal(resolveListingStatusAfterEdit(published, rotated), "published");
  });

  test("changing a price or a tool sends a published service back to draft", () => {
    const published = { ...withPassedCheck(storedService()), status: "published" as const };
    const value = draft();
    value.definition.plans[1] = { ...value.definition.plans[1], price: { status: "known", amount: 15, currency: "USD", period: "month" } };
    const repriced = buildListingUpdate(serviceInput({ service: { definition: value.definition } }), SECRET, {
      signingSecret: SECRET,
      userRefSalt: SALT,
    });
    assert.equal(resolveListingStatusAfterEdit(published, repriced), "draft");
  });

  test("any change to what the check verified invalidates it", () => {
    const current = withPassedCheck(storedService());
    const same = buildListingUpdate(serviceInput(), SECRET, { signingSecret: SECRET, userRefSalt: SALT });
    assert.equal(
      serviceConnectionConfigChanged(current, { integration: same.integration ?? null, service: same.service }),
      false
    );

    const newKey = buildListingUpdate(serviceInput(), { enc: "rotated", iv: "iv" }, { signingSecret: SECRET, userRefSalt: SALT });
    assert.equal(
      serviceConnectionConfigChanged(current, { integration: newKey.integration ?? null, service: newKey.service }),
      true
    );

    const moved = buildListingUpdate(
      serviceInput({ integration: { ...serviceInput().integration!, endpointUrl: "https://api2.acme.example/rearvy" } }),
      SECRET,
      { signingSecret: SECRET, userRefSalt: SALT }
    );
    assert.equal(
      serviceConnectionConfigChanged(current, { integration: moved.integration ?? null, service: moved.service }),
      true
    );
  });

  test("comparisons do not depend on the key order Firestore returns", () => {
    assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), canonicalJson({ a: { c: [3, { e: 5, f: 4 }], d: 2 }, b: 1 }));
    assert.notEqual(canonicalJson({ a: [1, 2] }), canonicalJson({ a: [2, 1] }));
    assert.equal(canonicalJson({ a: undefined, b: null }), canonicalJson({ b: null }));
  });
});

describe("credentials", () => {
  test("the server applies the setup package's rules to replacement credentials", () => {
    assert.deepEqual(validateServiceCredentialInput(serviceInput()), []);

    const weak = serviceInput({
      integration: { ...serviceInput().integration!, signingSecret: "abababababababababababababababababab" },
    });
    assert.ok(validateServiceCredentialInput(weak).some((line) => /not random enough/.test(line)));

    const placeholder = serviceInput({
      integration: { ...serviceInput().integration!, apiKey: "<YOUR_API_KEY_HERE_REPLACE_ME>" },
    });
    assert.ok(validateServiceCredentialInput(placeholder).some((line) => /placeholder/.test(line)));
  });

  test("an omitted signing secret keeps the stored one; an empty one clears it", () => {
    const keep = serviceInput({ integration: { ...serviceInput().integration!, signingSecret: undefined } });
    assert.deepEqual(resolveSigningSecretAction(keep), { action: "keep" });
    const clear = serviceInput({ integration: { ...serviceInput().integration!, signingSecret: "" } });
    assert.deepEqual(resolveSigningSecretAction(clear), { action: "clear" });
  });
});
