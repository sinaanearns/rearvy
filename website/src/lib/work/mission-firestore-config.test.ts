import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const repositoryRoot = path.resolve(process.cwd(), "..");

test("Firebase deployment targets the unified Firestore rules", async () => {
  const raw = await readFile(path.join(repositoryRoot, "firebase.json"), "utf8");
  const config = JSON.parse(raw) as { firestore?: { rules?: string } };

  assert.equal(config.firestore?.rules, "firestore.rules");
});

test("Firestore rules isolation test targets the unified rules on its probe port", async () => {
  const raw = await readFile(
    path.join(repositoryRoot, "firebase.rules-test.json"),
    "utf8"
  );
  const config = JSON.parse(raw) as {
    firestore?: { rules?: string };
    emulators?: {
      ui?: { enabled?: boolean };
      firestore?: { host?: string; port?: number };
    };
  };

  assert.equal(config.firestore?.rules, "firestore.rules");
  assert.equal(config.emulators?.ui?.enabled, false);
  assert.equal(config.emulators?.firestore?.host, "127.0.0.1");
  assert.equal(config.emulators?.firestore?.port, 8722);
});

test("Vercel schedules the protected work scheduler daily", async () => {
  const raw = await readFile(path.join(repositoryRoot, "vercel.json"), "utf8");
  const config = JSON.parse(raw) as {
    crons?: Array<{ path?: string; schedule?: string }>;
  };
  const schedulerCron = config.crons?.find(
    (cron) => cron.path === "/api/internal/work/scheduler/run?run=1"
  );

  assert.equal(schedulerCron?.schedule, "0 0 * * *");
});

test("autonomous mission collections are owner-readable and server-write-only", async () => {
  const rules = await readFile(
    path.join(repositoryRoot, "firestore.rules"),
    "utf8"
  );
  for (const collection of [
    "work_missions",
    "work_mission_cycles",
    "work_action_requests",
    "work_action_receipts",
    "work_mission_memories",
    "work_mission_procedures",
    "work_mission_browser_sessions",
  ]) {
    const block = rules.match(
      new RegExp(
        `match \\/${collection}\\/\\{[^}]+\\} \\{([\\s\\S]*?)\\n    \\}`
      )
    )?.[1];
    assert.ok(block, `Missing Firestore rule block for ${collection}`);
    assert.match(block, /resource\.data\.user_id == request\.auth\.uid/);
    assert.match(block, /allow create, update, delete: if false/);
  }
});

test("autonomous mission due, recovery, timeline, and approval indexes are committed", async () => {
  const raw = await readFile(
    path.join(repositoryRoot, "firestore.indexes.json"),
    "utf8"
  );
  const config = JSON.parse(raw) as {
    indexes?: Array<{
      collectionGroup?: string;
      fields?: Array<{ fieldPath?: string; order?: string }>;
    }>;
  };
  const signatures = new Set(
    (config.indexes ?? []).map(
      (index) =>
        `${index.collectionGroup}:${(index.fields ?? [])
          .map((field) => `${field.fieldPath}:${field.order}`)
          .join(",")}`
    )
  );

  for (const signature of [
    "work_missions:user_id:ASCENDING,updated_at:DESCENDING",
    "work_missions:status:ASCENDING,next_wake_at:ASCENDING",
    "work_missions:status:ASCENDING,lease_expires_at:ASCENDING",
    "work_mission_cycles:mission_id:ASCENDING,created_at:DESCENDING",
    "work_mission_cycles:user_id:ASCENDING,cycle_type:ASCENDING,created_at:DESCENDING",
    "work_action_requests:user_id:ASCENDING,status:ASCENDING,created_at:DESCENDING",
    "work_action_receipts:mission_id:ASCENDING,created_at:DESCENDING",
  ]) {
    assert.equal(signatures.has(signature), true, `Missing index ${signature}`);
  }
});

test("mission kill switches are unreadable and unwritable from any client", async () => {
  const rules = await readFile(
    path.join(repositoryRoot, "firestore.rules"),
    "utf8"
  );
  const block = rules.match(
    new RegExp(
      "match \\/work_mission_kill_switches\\/\\{[^}]+\\} \\{([\\s\\S]*?)\\n    \\}"
    )
  )?.[1];
  assert.ok(block, "Missing Firestore rule block for work_mission_kill_switches");
  assert.match(block, /allow read, create, update, delete: if false/);
});

test("agent messages are server-only and have indexes for timeline, steering, and deletion", async () => {
  const rules = await readFile(path.join(repositoryRoot, "firestore.rules"), "utf8");
  const block = rules.match(
    /match \/work_agent_messages\/\{[^}]+\} \{([\s\S]*?)\n    \}/
  )?.[1];
  assert.ok(block, "Missing Firestore rule block for agent messages");
  assert.match(block, /allow read, create, update, delete: if false/);

  const raw = await readFile(path.join(repositoryRoot, "firestore.indexes.json"), "utf8");
  const config = JSON.parse(raw) as {
    indexes?: Array<{
      collectionGroup?: string;
      fields?: Array<{ fieldPath?: string; order?: string }>;
    }>;
  };
  const signatures = new Set((config.indexes ?? []).map((index) =>
    `${index.collectionGroup}:${(index.fields ?? [])
      .map((field) => `${field.fieldPath}:${field.order}`)
      .join(",")}`
  ));
  for (const signature of [
    "work_agent_messages:user_id:ASCENDING,created_at:DESCENDING",
    "work_agent_messages:user_id:ASCENDING,mission_id:ASCENDING",
    "work_agent_messages:user_id:ASCENDING,mission_id:ASCENDING,role:ASCENDING,created_at:DESCENDING",
  ]) {
    assert.ok(signatures.has(signature), `Missing index ${signature}`);
  }
});

test("mission memory and procedure indexes are committed", async () => {
  const raw = await readFile(
    path.join(repositoryRoot, "firestore.indexes.json"),
    "utf8"
  );
  const config = JSON.parse(raw) as {
    indexes?: Array<{
      collectionGroup?: string;
      fields?: Array<{ fieldPath?: string; order?: string }>;
    }>;
  };
  const signatures = new Set(
    (config.indexes ?? []).map(
      (index) =>
        `${index.collectionGroup}:${(index.fields ?? [])
          .map((field) => `${field.fieldPath}:${field.order}`)
          .join(",")}`
    )
  );
  for (const signature of [
    "work_mission_memories:mission_id:ASCENDING,created_at:DESCENDING",
    "work_mission_procedures:user_id:ASCENDING,status:ASCENDING,updated_at:DESCENDING",
  ]) {
    assert.equal(signatures.has(signature), true, `Missing index ${signature}`);
  }
});

test("mission deletion queries have owner and mission indexes", async () => {
  const raw = await readFile(path.join(repositoryRoot, "firestore.indexes.json"), "utf8");
  const config = JSON.parse(raw) as {
    indexes?: Array<{
      collectionGroup?: string;
      fields?: Array<{ fieldPath?: string; order?: string }>;
    }>;
  };
  const signatures = new Set((config.indexes ?? []).map((index) =>
    `${index.collectionGroup}:${(index.fields ?? []).map((field) => field.fieldPath).join(",")}`
  ));
  for (const collection of [
    "work_mission_cycles",
    "work_action_requests",
    "work_action_receipts",
    "work_mission_memories",
    "work_mission_procedures",
    "work_mission_browser_sessions",
    "work_agent_messages",
  ]) {
    assert.ok(signatures.has(`${collection}:user_id,mission_id`), `Missing delete index for ${collection}`);
  }
  assert.ok(signatures.has("work_artifacts:user_id,payload.mission_id"));
});
