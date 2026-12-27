import assert from "node:assert/strict";
import test from "node:test";

import {
  auditProductionEnvironment,
  formatAuditResult,
  parseVercelEnvListOutput,
  readVercelProductionEnvironment,
} from "./verify-vercel-production-config.mjs";

const requiredKeys = [
  "FIREBASE_SERVICE_ACCOUNT",
  "FIREBASE_API_KEY",
  "FIREBASE_STORAGE_BUCKET",
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET",
  "NEXT_PUBLIC_APP_URL",
  "DODO_PAYMENTS_API_KEY",
  "DODO_PAYMENTS_ENVIRONMENT",
  "DODO_PAYMENTS_RETURN_URL",
  "DODO_PAYMENTS_WEBHOOK_SECRET",
  "DODO_REGULAR_PRODUCT_ID",
  "HOST",
  "INTEGRATION_ENCRYPTION_KEY",
  "NVIDIA_API_KEY",
  "ADMIN_SECRET",
];

function envEntries(keys, target = ["production"]) {
  return keys.map((key) => ({ key, target, type: "sensitive" }));
}

test("parses Vercel CLI progress before a JSON environment payload", () => {
  const entries = parseVercelEnvListOutput(
    `Vercel CLI 54.21.1\nRetrieving project…\n${JSON.stringify({
      envs: [{ key: "ADMIN_SECRET", target: ["production"], type: "sensitive" }],
    })}`
  );

  assert.deepEqual(entries, [
    { key: "ADMIN_SECRET", target: ["production"], type: "sensitive" },
  ]);
});

test("requires every critical variable to target production", () => {
  const audit = auditProductionEnvironment([
    ...envEntries(requiredKeys.filter((key) => key !== "ADMIN_SECRET")),
    { key: "ADMIN_SECRET", target: ["preview"], type: "sensitive" },
    { key: "CRON_SECRET", target: ["production"], type: "sensitive" },
  ]);

  assert.equal(audit.ok, false);
  assert.deepEqual(audit.missing, ["ADMIN_SECRET"]);
  assert.deepEqual(audit.missingGroups, []);
  assert.match(formatAuditResult(audit), /ADMIN_SECRET/);
});

test("accepts one worker secret and does not require every worker alias", () => {
  const audit = auditProductionEnvironment([
    ...envEntries(requiredKeys),
    { key: "WORK_SCHEDULER_SECRET", target: ["production"], type: "sensitive" },
  ]);

  assert.equal(audit.ok, true);
  assert.deepEqual(audit.missing, []);
  assert.deepEqual(audit.missingGroups, []);
});

test("rejects a Vercel command failure without exposing command output", () => {
  assert.throws(
    () =>
      readVercelProductionEnvironment({
        command: "vercel-test",
        spawn: () => ({ status: 1, stdout: "secret-value", stderr: "failed" }),
      }),
    /failed with exit code 1/
  );
});
