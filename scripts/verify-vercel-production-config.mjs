import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

/**
 * Required production configuration is checked by variable name and target
 * only. This command intentionally never pulls, prints, or validates secret
 * values, so it is safe to run in release logs.
 */

export const REQUIRED_PRODUCTION_KEYS = [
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

export const REQUIRED_PRODUCTION_KEY_GROUPS = [
  {
    label: "worker authentication",
    keys: [
      "CRON_SECRET",
      "WORK_SCHEDULER_SECRET",
      "WORK_RUNNER_SECRET",
      "SYNC_WORKER_SECRET",
      "AGENT_EVENTS_WORKER_SECRET",
    ],
  },
];

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Vercel CLI writes progress lines before its JSON payload. Parse only the
 * payload and reject malformed shapes rather than guessing from table output.
 */
export function parseVercelEnvListOutput(output) {
  const raw = String(output ?? "");
  const jsonStart = raw.indexOf("{");
  if (jsonStart < 0) {
    throw new Error("Vercel environment output did not contain a JSON payload.");
  }

  let parsed;
  try {
    parsed = JSON.parse(raw.slice(jsonStart));
  } catch {
    throw new Error("Vercel environment output contained invalid JSON.");
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.envs)) {
    throw new Error("Vercel environment output did not contain an envs array.");
  }

  return parsed.envs.filter(isRecord).map((entry) => ({
    key: typeof entry.key === "string" ? entry.key.trim() : "",
    target: Array.isArray(entry.target)
      ? entry.target.filter((value) => typeof value === "string").map((value) => value.trim())
      : [],
    type: typeof entry.type === "string" ? entry.type : "",
  }));
}

function productionEntries(entries) {
  return new Map(
    entries
      .filter((entry) => entry.key && entry.target.includes("production"))
      .map((entry) => [entry.key, entry])
  );
}

export function auditProductionEnvironment(entries) {
  const production = productionEntries(entries);
  const missing = REQUIRED_PRODUCTION_KEYS.filter((key) => !production.has(key));
  const missingGroups = REQUIRED_PRODUCTION_KEY_GROUPS.filter(
    (group) => !group.keys.some((key) => production.has(key))
  ).map((group) => ({ label: group.label, keys: [...group.keys] }));

  return {
    ok: missing.length === 0 && missingGroups.length === 0,
    configuredCount: production.size,
    requiredCount: REQUIRED_PRODUCTION_KEYS.length,
    missing,
    missingGroups,
  };
}

export function readVercelProductionEnvironment({
  scope = process.env.VERCEL_SCOPE?.trim() || "",
  command,
  spawn = spawnSync,
} = {}) {
  const args = ["env", "ls", "production", "--format", "json"];
  if (scope && !/^[A-Za-z0-9_-]+$/.test(scope)) {
    throw new Error("VERCEL_SCOPE must contain only letters, numbers, underscores, or hyphens.");
  }

  let executable = command;
  let executableArgs = args;
  if (!executable && process.platform === "win32") {
    // Windows cannot spawn a .cmd shim with shell:false. Invoke the fixed
    // command through cmd.exe after validating the only interpolated value.
    executable = process.env.ComSpec || "cmd.exe";
    const scopeArgument = scope ? ` --scope ${scope}` : "";
    executableArgs = [
      "/d",
      "/s",
      "/c",
      `vercel env ls production --format json${scopeArgument}`,
    ];
  } else if (!executable) {
    executable = "vercel";
    if (scope) executableArgs = [...args, "--scope", scope];
  } else if (scope) {
    executableArgs = [...args, "--scope", scope];
  }

  const result = spawn(executable, executableArgs, {
    encoding: "utf8",
    shell: false,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      result.error?.code === "ENOENT"
        ? "Vercel CLI is not installed or is not available on PATH."
        : `Vercel environment listing failed with exit code ${result.status ?? "unknown"}.`
    );
  }

  return parseVercelEnvListOutput(result.stdout);
}

export function formatAuditResult(audit) {
  const lines = [
    `Production configuration preflight: ${audit.ok ? "passed" : "failed"}.`,
    `Production variable names present: ${audit.configuredCount}.`,
  ];
  if (audit.missing.length) {
    lines.push(`Missing required production variables: ${audit.missing.join(", ")}.`);
  }
  for (const group of audit.missingGroups) {
    lines.push(`Missing ${group.label}; configure one of: ${group.keys.join(", ")}.`);
  }
  return lines.join("\n");
}

async function main() {
  try {
    const entries = readVercelProductionEnvironment();
    const audit = auditProductionEnvironment(entries);
    console.log(formatAuditResult(audit));
    if (!audit.ok) process.exitCode = 1;
  } catch (error) {
    console.error(
      `Production configuration preflight failed: ${error instanceof Error ? error.message : "Unknown error."}`
    );
    process.exitCode = 1;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
