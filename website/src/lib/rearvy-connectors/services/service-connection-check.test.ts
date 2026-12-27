import assert from "node:assert/strict";
import test, { describe } from "node:test";

import {
  serviceDefinitionFromPackage,
  serviceSetupPackageSchema,
  type ServiceDefinition,
} from "@/lib/business-listings/setup-package";
import { SERVICE_SETUP_EXAMPLE_PACKAGE } from "@/lib/business-listings/setup-prompt";
import type { ServiceTarget } from "./service-client";
import { runServiceConnectionCheck } from "./service-connection-check";
import {
  REFERENCE_API_KEY,
  REFERENCE_SIGNING_SECRET,
  startReferenceService,
  type ReferenceServiceOptions,
} from "./reference-service.test-support";

const CHECK_REF = "c".repeat(64);

function definition(): ServiceDefinition {
  const pkg = JSON.parse(JSON.stringify(SERVICE_SETUP_EXAMPLE_PACKAGE));
  pkg.credentials = { apiKey: REFERENCE_API_KEY, signingSecret: REFERENCE_SIGNING_SECRET };
  return serviceDefinitionFromPackage(serviceSetupPackageSchema.parse(pkg));
}

function target(url: string): ServiceTarget {
  return {
    serviceId: "listing_1",
    serviceName: "Acme Docs",
    url: new URL(url),
    authHeader: "Authorization",
    authScheme: "Bearer",
    apiKey: REFERENCE_API_KEY,
    signingSecret: REFERENCE_SIGNING_SECRET,
    timeoutMs: 3_000,
  };
}

async function check(options: ReferenceServiceOptions = {}, overrides: Partial<ServiceTarget> = {}) {
  const service = await startReferenceService(options);
  try {
    return await runServiceConnectionCheck({
      target: { ...target(service.url), ...overrides },
      definition: definition(),
      checkUserRef: CHECK_REF,
    });
  } finally {
    await service.close();
  }
}

describe("connection check", () => {
  test("passes a service that implements the contract it declared", async () => {
    const report = await check();
    assert.deepEqual(report.errors, []);
    assert.equal(report.status, "passed");
    assert.ok(typeof report.latencyMs === "number");
  });

  test("fails an endpoint that accepts forged signatures", async () => {
    const report = await check({ verifySignature: false });
    assert.equal(report.status, "failed");
    assert.ok(report.errors.some((error) => /invalid X-Rearvy-Signature/.test(error)));
  });

  test("fails an endpoint that accepts any API key", async () => {
    const report = await check({ verifyApiKey: false });
    assert.equal(report.status, "failed");
    assert.ok(report.errors.some((error) => /wrong API key/.test(error)));
  });

  test("fails when Rearvy's own credentials are refused (a revoked key)", async () => {
    const report = await check({}, { apiKey: "rk_live_revoked_key_000000000000" });
    assert.equal(report.status, "failed");
    assert.match(report.errors[0], /health check failed.*refused Rearvy's credentials/);
  });

  test("fails when a declared tool is missing from the live service", async () => {
    const report = await check({ healthTools: [] });
    assert.ok(report.errors.some((error) => /does not list these declared tools: summarize/.test(error)));
  });

  test("warns about live tools the package does not declare", async () => {
    const report = await check({ healthTools: ["summarize", "translate"] });
    assert.equal(report.status, "passed");
    assert.ok(report.warnings.some((warning) => /translate/.test(warning)));
  });

  test("fails a service whose live pricing contradicts what it declared", async () => {
    const report = await check({ freeAccess: "credits" });
    assert.equal(report.status, "failed");
    assert.ok(report.errors.some((error) => /reported 'credits' access on Free, but declared 'free'/.test(error)));
  });

  test("fails an endpoint that is not listening", async () => {
    const service = await startReferenceService();
    const url = service.url;
    await service.close();
    const report = await runServiceConnectionCheck({
      target: target(url),
      definition: definition(),
      checkUserRef: CHECK_REF,
    });
    assert.equal(report.status, "failed");
    assert.match(report.errors[0], /temporarily unavailable/);
  });
});
