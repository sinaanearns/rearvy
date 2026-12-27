#!/usr/bin/env node
/**
 * Firestore security-rules isolation tests.
 *
 * Runs against the Firestore emulator over its REST API, so it needs no extra
 * npm dependency. The emulator accepts an unsigned JWT as an identity, which is
 * how each case impersonates a specific user without real credentials.
 *
 * Requires a JVM (the emulator is a Java process) and the Firebase CLI.
 *
 *   npm run test:rules
 *
 * When Java is missing the script exits 0 with an explicit skip message rather
 * than failing CI for an environment gap — but it never reports a pass it did
 * not actually observe.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const PROJECT_ID = "rearvy-rules-test";
const HOST = "127.0.0.1";
const PORT = 8722;
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEST_CONFIG_PATH = path.join(REPOSITORY_ROOT, "firebase.rules-test.json");
const FIREBASE_CLI_PATH = path.join(
  REPOSITORY_ROOT,
  "node_modules",
  "firebase-tools",
  "lib",
  "bin",
  "firebase.js"
);
const BASE = `http://${HOST}:${PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const MAX_EMULATOR_OUTPUT_LENGTH = 12_000;
const DEFAULT_EMULATOR_START_TIMEOUT_MS = 5 * 60_000;
const CONFIGURED_JAVA_HOME =
  process.env.FIRESTORE_EMULATOR_JAVA_HOME || process.env.JAVA_HOME;
const CONFIGURED_JAVA_BIN = CONFIGURED_JAVA_HOME
  ? path.join(CONFIGURED_JAVA_HOME, "bin")
  : null;
const JAVA_COMMAND = CONFIGURED_JAVA_BIN
  ? path.join(CONFIGURED_JAVA_BIN, process.platform === "win32" ? "java.exe" : "java")
  : "java";

function getJavaEnvironment() {
  if (!CONFIGURED_JAVA_BIN) return process.env;

  return {
    ...process.env,
    PATH: `${CONFIGURED_JAVA_BIN}${path.delimiter}${process.env.PATH || ""}`,
  };
}

function getJavaMajorVersion() {
  const result = spawnSync(JAVA_COMMAND, ["-version"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: getJavaEnvironment(),
  });
  if (result.status !== 0) return null;

  const versionOutput = `${result.stdout || ""}\n${result.stderr || ""}`;
  const match = versionOutput.match(/(?:openjdk|java) version "(\d+)/i);
  const major = Number(match?.[1]);
  return Number.isSafeInteger(major) ? major : null;
}

function captureProcessOutput(childProcess) {
  let output = "";
  const capture = (chunk) => {
    output = `${output}${chunk}`.slice(-MAX_EMULATOR_OUTPUT_LENGTH);
  };

  childProcess.stdout?.setEncoding("utf8");
  childProcess.stderr?.setEncoding("utf8");
  childProcess.stdout?.on("data", capture);
  childProcess.stderr?.on("data", capture);

  return () => output.trim();
}

function stopEmulator(emulator) {
  if (!emulator.pid) return;

  if (process.platform === "win32") {
    // Firebase CLI starts the Java emulator as a child process. Killing only the
    // CLI leaves that child listening on the test port, so stop the exact tree.
    spawnSync("taskkill.exe", ["/pid", String(emulator.pid), "/T", "/F"], {
      stdio: "ignore",
    });
    return;
  }

  emulator.kill("SIGTERM");
}

/**
 * An unsigned JWT. The emulator does not verify signatures, so this is enough
 * to make a request arrive as a specific authenticated user.
 */
function fakeIdToken(userId) {
  const encode = (value) =>
    Buffer.from(JSON.stringify(value))
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const now = Math.floor(Date.now() / 1000);
  return [
    encode({ alg: "none", typ: "JWT" }),
    encode({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      auth_time: now,
      user_id: userId,
      sub: userId,
      iat: now,
      exp: now + 3600,
      firebase: { identities: {}, sign_in_provider: "custom" },
    }),
    "",
  ].join(".");
}

async function request(method, path, { userId, body } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (userId) headers.Authorization = `Bearer ${fakeIdToken(userId)}`;
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  return response.status;
}

/** Writes a document bypassing rules, so a read test has something to read. */
async function seed(path, fields) {
  const response = await fetch(
    `http://${HOST}:${PORT}/v1/projects/${PROJECT_ID}/databases/(default)/documents${path}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        // The emulator's owner token bypasses rules, which is what seeding needs.
        Authorization: "Bearer owner",
      },
      body: JSON.stringify({ fields }),
    }
  );
  if (!response.ok) {
    throw new Error(`Seeding ${path} failed with ${response.status}`);
  }
}

const stringField = (value) => ({ stringValue: value });

const results = [];
function record(name, passed, detail) {
  results.push({ name, passed, detail });
  process.stdout.write(`${passed ? "ok  " : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}\n`);
}

async function expectStatus(name, actual, allowed) {
  const passed = allowed.includes(actual);
  record(name, passed, passed ? "" : `got ${actual}, expected one of ${allowed.join("/")}`);
}

const OWNER = "user_owner";
const INTRUDER = "user_intruder";
const DENIED = [403];
const ALLOWED = [200];

async function runCases() {
  const ownerScoped = [
    "work_missions",
    "work_mission_cycles",
    "work_action_requests",
    "work_action_receipts",
    "work_mission_memories",
    "work_mission_procedures",
    "work_mission_browser_sessions",
    "chats",
    "memories",
    "clip_jobs",
    "orchestration_tasks",
    "knowledge_documents",
    "knowledge_chunks",
    "integrations",
    "ai_activity",
  ];

  for (const collection of ownerScoped) {
    await seed(`/${collection}/doc_1`, { user_id: stringField(OWNER) });

    await expectStatus(
      `${collection}: the owner can read their own record`,
      await request("GET", `/${collection}/doc_1`, { userId: OWNER }),
      ALLOWED
    );
    await expectStatus(
      `${collection}: another user cannot read it`,
      await request("GET", `/${collection}/doc_1`, { userId: INTRUDER }),
      DENIED
    );
    await expectStatus(
      `${collection}: an anonymous caller cannot read it`,
      await request("GET", `/${collection}/doc_1`),
      DENIED
    );
    await expectStatus(
      `${collection}: the owner cannot write it directly`,
      await request("PATCH", `/${collection}/doc_1`, {
        userId: OWNER,
        body: { fields: { user_id: stringField(OWNER), tampered: stringField("1") } },
      }),
      DENIED
    );
    await expectStatus(
      `${collection}: the owner cannot delete it directly`,
      await request("DELETE", `/${collection}/doc_1`, { userId: OWNER }),
      DENIED
    );
    // Reassigning a record to another user would, for a memory, inject the
    // attacker's text into that user's agent context.
    await expectStatus(
      `${collection}: the owner cannot reassign it to another user`,
      await request("PATCH", `/${collection}/doc_1`, {
        userId: OWNER,
        body: { fields: { user_id: stringField(INTRUDER) } },
      }),
      DENIED
    );
    await expectStatus(
      `${collection}: a client cannot create a record directly`,
      await request("PATCH", `/${collection}/client_created`, {
        userId: OWNER,
        body: { fields: { user_id: stringField(OWNER) } },
      }),
      DENIED
    );
  }

  // Kill switches are closed to every client, including the owner: a halted
  // mission must not be able to read or clear its own stop signal.
  await seed("/work_mission_kill_switches/global", {
    scope: stringField("global"),
    reason: stringField("incident"),
  });
  await expectStatus(
    "work_mission_kill_switches: no client can read a switch",
    await request("GET", "/work_mission_kill_switches/global", { userId: OWNER }),
    DENIED
  );
  await expectStatus(
    "work_mission_kill_switches: no client can write a switch",
    await request("PATCH", "/work_mission_kill_switches/global", {
      userId: OWNER,
      body: { fields: { active: { booleanValue: false } } },
    }),
    DENIED
  );

  // Service enablements, invocation records, receipts, and stats are
  // server-only: even their owner cannot read or write them from a client.
  for (const collection of [
    "service_enablements",
    "service_invocations",
    "service_usage_receipts",
    "service_stats",
    "work_agents",
    "work_agent_messages",
    "work_agent_invites",
    "work_agent_usage",
    "work_agent_usage_reservations",
    "work_platform_usage",
    "work_agent_computer_leases",
    // The roster of named workers and the owner's own limits on them.
    "work_coworkers",
    "work_boundaries",
    // Automations built and run from chat: definitions, runs, tables, secrets.
    "flows",
    "flow_versions",
    "flow_runs",
    "flow_run_steps",
    "flow_webhooks",
    "flow_tables",
    "flow_table_rows",
    "flow_state",
    "flow_secrets",
    "flow_usage",
    // "Sign in with Rearvy": clients, codes, grants, and tokens.
    "oauth_clients",
    "oauth_codes",
    "oauth_grants",
    "oauth_tokens",
    // Computer execution leases, provider quotas, and the free chat allowance.
    "computer_use_sessions",
    "computer_use_usage",
    "free_cloud_chat_allowances",
    "work_computer_provider_budget",
    "work_computer_homes",
    "user_activity_days",
    // Credentials and money: key hashes, credit ledgers, checkouts, earnings.
    "rearvy_api_keys",
    "rearvy_cli_auth_codes",
    "api_credit_accounts",
    "api_credit_accounts/account_1/ledger",
    "billing_checkout_sessions",
    "service_earnings",
    "service_earnings/owner_1/payouts",
    // Connectors carry encrypted OAuth secrets and each user's tokens.
    "connector_definitions",
    "connector_installations",
    "connector_oauth_states",
    // Business catalogue, cross-app tool calls, and sign-in-free setup claims.
    "business_listings",
    "service_calls",
    "service_delegations",
    "business_domain_claims",
    // Invite-only business accounts: hashed invites, members with roles, businesses.
    "account_businesses",
    "account_members",
    "account_invites",
    "account_assistants",
    "account_assistant_snapshots",
    "account_capture_events",
    "account_usage",
    "account_phone_numbers",
    "account_phone_consents",
    "account_phone_opt_outs",
    "account_phone_call_requests",
    "account_phone_calls",
    "account_assistant_tasks",
    "insight_competitors",
    "platform_settings",
    // The rest of the worker roster, the owner question queue, the login vault,
    // third-party API keys, feedback, and pages a worker shared.
    "work_coworker_groups",
    "work_coworker_qualities",
    "work_coworker_reviews",
    "work_coworker_assignments",
    "work_owner_questions",
    "work_logins",
    "work_api_keys",
    "web_api_sites",
    "web_api_jobs",
    "web_api_desktops",
    "work_feedback",
    "shared_pages",
  ]) {
    await seed(`/${collection}/doc_1`, { user_id: stringField(OWNER) });
    await expectStatus(
      `${collection}: the owner cannot read it from a client`,
      await request("GET", `/${collection}/doc_1`, { userId: OWNER }),
      DENIED
    );
    await expectStatus(
      `${collection}: the owner cannot write it from a client`,
      await request("PATCH", `/${collection}/doc_1`, {
        userId: OWNER,
        body: { fields: { user_id: stringField(OWNER), status: stringField("enabled") } },
      }),
      DENIED
    );
  }

  // The audit trail is written only by the server. A person may read their own
  // entries, but can neither add one nor change or remove one, so the record of
  // what they did cannot be forged or scrubbed by them.
  await seed("/audit_logs/event_1", { userId: stringField(OWNER), action: stringField("consent_granted") });
  await expectStatus(
    "audit_logs: the owner can read their own entry",
    await request("GET", "/audit_logs/event_1", { userId: OWNER }),
    ALLOWED
  );
  await expectStatus(
    "audit_logs: another user cannot read it",
    await request("GET", "/audit_logs/event_1", { userId: INTRUDER }),
    DENIED
  );
  await expectStatus(
    "audit_logs: the owner cannot forge a new entry under their own id",
    await request("PATCH", "/audit_logs/event_2", {
      userId: OWNER,
      body: { fields: { userId: stringField(OWNER), action: stringField("nothing_happened_here") } },
    }),
    DENIED
  );
  await expectStatus(
    "audit_logs: the owner cannot rewrite an existing entry",
    await request("PATCH", "/audit_logs/event_1", {
      userId: OWNER,
      body: { fields: { userId: stringField(OWNER), action: stringField("edited") } },
    }),
    DENIED
  );
  await expectStatus(
    "audit_logs: the owner cannot delete an entry",
    await request("DELETE", "/audit_logs/event_1", { userId: OWNER }),
    DENIED
  );

  // A profile carries the entitlement the server trusts. The owner may read it,
  // but a client write would be a self-service upgrade to a paid plan.
  await seed(`/profiles/${OWNER}`, {
    plan: stringField("free"),
    email: stringField("owner@example.com"),
  });
  await expectStatus(
    "profiles: the owner reads their own profile",
    await request("GET", `/profiles/${OWNER}`, { userId: OWNER }),
    ALLOWED
  );
  await expectStatus(
    "profiles: another user cannot read it",
    await request("GET", `/profiles/${OWNER}`, { userId: INTRUDER }),
    DENIED
  );
  await expectStatus(
    "profiles: the owner cannot self-grant a paid plan",
    await request("PATCH", `/profiles/${OWNER}`, {
      userId: OWNER,
      body: { fields: { plan: stringField("pro") } },
    }),
    DENIED
  );
  await expectStatus(
    "profiles: another user cannot rewrite someone else's plan",
    await request("PATCH", `/profiles/${OWNER}`, {
      userId: INTRUDER,
      body: { fields: { plan: stringField("pro") } },
    }),
    DENIED
  );
  await expectStatus(
    "profiles: a client cannot create a profile with a paid plan",
    await request("PATCH", `/profiles/${INTRUDER}`, {
      userId: INTRUDER,
      body: { fields: { plan: stringField("pro") } },
    }),
    DENIED
  );

  // Legacy per-user subcollections are keyed by the path, so only the user the
  // path names may touch them.
  for (const subcollection of ["workflows", "trusted_workflows", "execution_state"]) {
    const path = `/users/${OWNER}/${subcollection}/doc_1`;
    await seed(path, { user_id: stringField(OWNER) });
    await expectStatus(
      `users/${subcollection}: the owner can read their own record`,
      await request("GET", path, { userId: OWNER }),
      ALLOWED
    );
    await expectStatus(
      `users/${subcollection}: another user cannot read it`,
      await request("GET", path, { userId: INTRUDER }),
      DENIED
    );
    await expectStatus(
      `users/${subcollection}: another user cannot write it`,
      await request("PATCH", path, {
        userId: INTRUDER,
        body: { fields: { user_id: stringField(INTRUDER) } },
      }),
      DENIED
    );
  }
  await seed(`/users/${OWNER}/execution_logs/log_1`, { user_id: stringField(OWNER) });
  await expectStatus(
    "users/execution_logs: the owner cannot rewrite a log entry",
    await request("PATCH", `/users/${OWNER}/execution_logs/log_1`, {
      userId: OWNER,
      body: { fields: { user_id: stringField(OWNER), edited: stringField("1") } },
    }),
    DENIED
  );

  await seed("/push_tokens/token_1", { user_id: stringField(OWNER) });
  await expectStatus(
    "push_tokens: registration tokens are unreadable by any client",
    await request("GET", "/push_tokens/token_1", { userId: OWNER }),
    DENIED
  );

  await seed(`/notification_preferences/${OWNER}`, {
    user_id: stringField(OWNER),
    push_enabled: { booleanValue: true },
  });
  await expectStatus(
    "notification_preferences: the owner reads their own policy",
    await request("GET", `/notification_preferences/${OWNER}`, { userId: OWNER }),
    ALLOWED
  );
  await expectStatus(
    "notification_preferences: another user cannot read it",
    await request("GET", `/notification_preferences/${OWNER}`, { userId: INTRUDER }),
    DENIED
  );
  await expectStatus(
    "notification_preferences: the owner cannot write it directly",
    await request("PATCH", `/notification_preferences/${OWNER}`, {
      userId: OWNER,
      body: { fields: { push_enabled: { booleanValue: false } } },
    }),
    DENIED
  );
}

function getEmulatorStartTimeoutMs() {
  const configured = Number(process.env.FIRESTORE_EMULATOR_START_TIMEOUT_MS);
  return Number.isSafeInteger(configured) && configured > 0
    ? configured
    : DEFAULT_EMULATOR_START_TIMEOUT_MS;
}

async function waitForEmulator(timeoutMs = getEmulatorStartTimeoutMs()) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://${HOST}:${PORT}/`);
      if (response.status < 500) return true;
    } catch {
      // Still starting.
    }
    await delay(500);
  }
  return false;
}

async function main() {
  const javaMajorVersion = getJavaMajorVersion();
  if (!javaMajorVersion || javaMajorVersion < 21) {
    process.stdout.write(
      `SKIP: the Firestore emulator needs JDK 21 or newer.${
        javaMajorVersion ? ` Found JDK ${javaMajorVersion}.` : ""
      } Install a compatible JDK, then run \`npm run test:rules\`.\n`
    );
    process.exit(0);
  }

  const emulator = spawn(
    process.execPath,
    [
      FIREBASE_CLI_PATH,
      "--config",
      TEST_CONFIG_PATH,
      "emulators:start",
      "--only",
      "firestore",
      "--project",
      PROJECT_ID,
    ],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...getJavaEnvironment(),
        FIRESTORE_EMULATOR_PORT: String(PORT),
      },
      cwd: REPOSITORY_ROOT,
    }
  );
  const readEmulatorOutput = captureProcessOutput(emulator);
  let spawnError = null;
  emulator.once("error", (error) => {
    spawnError = error;
  });

  let exitCode = 1;
  try {
    if (!(await waitForEmulator())) {
      const detail = spawnError?.message || readEmulatorOutput();
      process.stdout.write(
        `FAIL: the Firestore emulator did not start in time.${detail ? `\n${detail}\n` : "\n"}`
      );
      return;
    }
    await runCases();
    const failed = results.filter((entry) => !entry.passed);
    process.stdout.write(
      `\n${results.length - failed.length}/${results.length} rules checks passed.\n`
    );
    exitCode = failed.length === 0 ? 0 : 1;
  } finally {
    stopEmulator(emulator);
    process.exit(exitCode);
  }
}

main().catch((error) => {
  process.stdout.write(`FAIL: ${error?.message || error}\n`);
  process.exit(1);
});
