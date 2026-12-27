import assert from "node:assert/strict";
import test, { describe } from "node:test";

import type { BusinessListingRecord, ServiceInvocationRecord } from "@/lib/firebase/schema";
import {
  serviceDefinitionFromPackage,
  serviceSetupPackageSchema,
} from "@/lib/business-listings/setup-package";
import { SERVICE_SETUP_EXAMPLE_PACKAGE } from "@/lib/business-listings/setup-prompt";
import {
  invocationDocId,
  linkUrlBelongsToService,
  MAX_TOOL_NAME_LENGTH,
  planInvocationClaim,
  RUNNING_STALE_AFTER_MS,
  serviceConnectorId,
  serviceRuntimeBlocker,
  serviceToolName,
  serviceUserRef,
} from "./service-runtime-state";

const NOW = Date.parse("2026-09-25T10:00:00Z");

function invocation(overrides: Partial<ServiceInvocationRecord>): ServiceInvocationRecord {
  return {
    id: "a".repeat(64),
    user_id: "user-1",
    tool_call_id: "call-1",
    listing_id: "listing-1",
    tool_id: "summarize",
    invocation_id: "inv-1",
    state: "running",
    approval_required: false,
    access: null,
    plan_id: null,
    quote: null,
    job: null,
    receipt_id: null,
    failure: null,
    attempts: [],
    created_at: new Date(NOW).toISOString(),
    updated_at: new Date(NOW).toISOString(),
    ...overrides,
  };
}

function callableRecord(overrides: Record<string, unknown> = {}) {
  const pkg = JSON.parse(JSON.stringify(SERVICE_SETUP_EXAMPLE_PACKAGE));
  pkg.credentials = {
    apiKey: "rk_live_4f9a2c7e1b8d3f6a0c5e9b2d7f1a4c8e",
    signingSecret: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  };
  const definition = serviceDefinitionFromPackage(serviceSetupPackageSchema.parse(pkg));
  return {
    status: "published",
    integration: {
      endpoint_url: "https://api.acme.example/rearvy",
      auth_header: "Authorization",
      auth_scheme: "Bearer",
      api_key_enc: "enc",
      api_key_iv: "iv",
      signing_secret_enc: "enc",
      signing_secret_iv: "iv",
      agent_prompt: "x",
      guide: "y",
    },
    service: {
      package_format: "rearvy.service-setup",
      package_version: "1.0",
      imported_at: "2026-09-25T09:00:00Z",
      definition,
      user_ref_salt_enc: "enc",
      user_ref_salt_iv: "iv",
      connection_check: { status: "passed", checked_at: "", errors: [], warnings: [], latency_ms: 10 },
      health: { status: "ok", reason: null, updated_at: "" },
    },
    ...overrides,
  } as unknown as Pick<BusinessListingRecord, "status" | "integration" | "service">;
}

describe("opaque references", () => {
  test("are stable per service, unlinkable across services, and never contain the user id", () => {
    const one = serviceUserRef("salt-a", "user-1");
    assert.equal(one, serviceUserRef("salt-a", "user-1"));
    assert.notEqual(one, serviceUserRef("salt-b", "user-1"));
    assert.notEqual(one, serviceUserRef("salt-a", "user-2"));
    assert.match(one, /^[0-9a-f]{64}$/);
    assert.doesNotMatch(one, /user/);
  });

  test("invocation records are per user and per tool call", () => {
    assert.equal(invocationDocId("u1", "c1"), invocationDocId("u1", "c1"));
    assert.notEqual(invocationDocId("u1", "c1"), invocationDocId("u2", "c1"));
    assert.notEqual(invocationDocId("u1", "c1"), invocationDocId("u1", "c2"));
  });
});

describe("invocation claims", () => {
  test("start fresh, after approval, or after a refusal that ran nothing", () => {
    assert.deepEqual(planInvocationClaim(null, NOW), { action: "start" });
    assert.equal(planInvocationClaim(invocation({ state: "awaiting_approval" }), NOW).action, "start");
    assert.equal(planInvocationClaim(invocation({ state: "failed" }), NOW).action, "start");
  });

  test("never re-run a success, and never race a running call", () => {
    assert.equal(planInvocationClaim(invocation({ state: "succeeded" }), NOW).action, "completed");
    assert.equal(planInvocationClaim(invocation({ state: "running" }), NOW + 1_000).action, "in_progress");
  });

  test("ask the service about anything unknown, pending, or abandoned mid-run", () => {
    assert.equal(planInvocationClaim(invocation({ state: "uncertain" }), NOW).action, "resolve");
    assert.equal(planInvocationClaim(invocation({ state: "pending_job" }), NOW).action, "resolve");
    assert.equal(
      planInvocationClaim(invocation({ state: "running" }), NOW + RUNNING_STALE_AFTER_MS + 1).action,
      "resolve"
    );
  });
});

describe("callable services", () => {
  test("a published, checked, healthy service with credentials is callable", () => {
    assert.equal(serviceRuntimeBlocker(callableRecord()), null);
  });

  test("anything short of that is not", () => {
    const base = callableRecord();
    assert.match(serviceRuntimeBlocker({ ...base, status: "draft" }) ?? "", /not published/);
    assert.match(
      serviceRuntimeBlocker({ ...base, service: { ...base.service!, connection_check: null } }) ?? "",
      /not been verified/
    );
    assert.match(
      serviceRuntimeBlocker({
        ...base,
        service: {
          ...base.service!,
          health: { status: "auth_failed", reason: "Refused the key.", updated_at: "" },
        },
      }) ?? "",
      /Refused the key/
    );
    assert.match(
      serviceRuntimeBlocker({ ...base, integration: { ...base.integration!, signing_secret_enc: null } }) ?? "",
      /no stored credentials/
    );
    assert.match(
      serviceRuntimeBlocker({ ...base, service: { ...base.service!, definition: { tools: [] } } }) ?? "",
      /no longer valid/
    );
  });
});

describe("names", () => {
  test("connector ids are readable, stable, and unique per listing", () => {
    assert.equal(serviceConnectorId("AbC123xyz", "Acme Docs!"), "acme-docs-abc123");
    assert.equal(serviceConnectorId("zzz999", "???"), "service-zzz999");
    assert.notEqual(serviceConnectorId("aaa111", "Acme"), serviceConnectorId("bbb222", "Acme"));
  });

  test("tool names never exceed the provider limit and never collide when shortened", () => {
    const connectorId = serviceConnectorId("abcdef123", "A very long service name that goes on");
    const long = serviceToolName(connectorId, "export.video.with.a.really.long.identifier.name");
    const other = serviceToolName(connectorId, "export.video.with.a.really.long.identifier.other");
    assert.ok(long.length <= MAX_TOOL_NAME_LENGTH);
    assert.ok(long.startsWith("ext_"));
    assert.notEqual(long, other);
    assert.equal(serviceToolName("acme-docs-abc123", "summarize"), "ext_acme_docs_abc123_summarize");
  });
});

describe("account-link destinations", () => {
  const urls = ["https://acme.example", "https://api.acme.example/rearvy"];

  test("allow the service's own site and its subdomains", () => {
    assert.equal(linkUrlBelongsToService("https://acme.example/rearvy/link?s=1", urls), true);
    assert.equal(linkUrlBelongsToService("https://auth.acme.example/link", urls), true);
    assert.equal(linkUrlBelongsToService("https://www.acme.example/link", urls), true);
  });

  test("refuse lookalikes, other sites, and plain HTTP", () => {
    assert.equal(linkUrlBelongsToService("https://acme.example.evil.com/link", urls), false);
    assert.equal(linkUrlBelongsToService("https://evilacme.example/link", urls), false);
    assert.equal(linkUrlBelongsToService("http://acme.example/link", urls), false);
    assert.equal(linkUrlBelongsToService("not a url", urls), false);
  });
});
