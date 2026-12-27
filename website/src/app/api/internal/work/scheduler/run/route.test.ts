import test from "node:test";
import assert from "node:assert/strict";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";

import {
  isScheduledJobAuthorized,
  isWorkSchedulerRequestAuthorized,
  normalizeSchedulerLimit,
} from "@/lib/work/scheduler-auth";

function makeRequest(url: string, headers?: Record<string, string>) {
  return {
    headers: new Headers(headers),
    nextUrl: new URL(url),
  };
}

test("normalizeSchedulerLimit clamps scheduler limits", () => {
  assert.equal(normalizeSchedulerLimit("0"), 1);
  assert.equal(normalizeSchedulerLimit("500"), 100);
  assert.equal(normalizeSchedulerLimit("bad"), 25);
  assert.equal(normalizeSchedulerLimit("12"), 12);
});

test("isWorkSchedulerRequestAuthorized accepts scheduler header or query secret", () => {
  assert.equal(
    isWorkSchedulerRequestAuthorized(
      makeRequest("https://example.com/api/internal/work/scheduler/run?run=1", {
        "x-work-scheduler-secret": "secret",
      }),
      "secret"
    ),
    true
  );
  assert.equal(
    isWorkSchedulerRequestAuthorized(
      makeRequest("https://example.com/api/internal/work/scheduler/run?run=1&secret=secret"),
      "secret"
    ),
    true
  );
  assert.equal(
    isWorkSchedulerRequestAuthorized(
      makeRequest("https://example.com/api/internal/work/scheduler/run?run=1", {
        "x-work-scheduler-secret": "wrong",
      }),
      "secret"
    ),
    false
  );
  assert.equal(
    isWorkSchedulerRequestAuthorized(
      makeRequest("https://example.com/api/internal/work/scheduler/run?run=1", {
        authorization: "Bearer secret",
      }),
      "secret"
    ),
    true
  );
});

test("Cloud Scheduler requires a valid Google token bound to the job and service account", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] });
  const origin = "https://rearvy-web.example";
  const serviceAccount = "scheduler@example.iam.gserviceaccount.com";
  const env = {
    GOOGLE_CLOUD_SCHEDULER_ORIGIN: origin,
    GOOGLE_CLOUD_SCHEDULER_SERVICE_ACCOUNT: serviceAccount,
  };
  const job = "/api/internal/work/scheduler/run";
  const scheduledUrl = origin + job + "?limit=50";
  async function authorize(email: string, audience: string, verified: boolean, expiry = "5m") {
    const token = await new SignJWT({ email, email_verified: verified })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuer("https://accounts.google.com")
      .setSubject("123456789")
      .setAudience(audience)
      .setExpirationTime(expiry)
      .sign(privateKey);
    return isScheduledJobAuthorized(
      makeRequest(scheduledUrl, { authorization: "Bearer " + token }),
      "",
      job,
      env,
      keys,
    );
  }
  assert.equal(await authorize(serviceAccount, origin + job, true), true);
  assert.equal(await authorize(serviceAccount, origin + "/api/internal/daily", true), false);
  assert.equal(await authorize("other@example.iam.gserviceaccount.com", origin + job, true), false);
  assert.equal(await authorize(serviceAccount, origin + job, false), false);
  assert.equal(await authorize(serviceAccount, origin + job, true, "1m ago"), false);
});