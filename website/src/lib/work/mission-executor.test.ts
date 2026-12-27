import assert from "node:assert/strict";
import test from "node:test";

import type { Firestore } from "firebase-admin/firestore";

import {
  dispatchLocalMissionAction,
  evaluateMissionBrowserScope,
  evaluateMissionLocalScope,
  isExternalMissionBackend,
  isSafeRelativePath,
  maskMissionPayload,
  reconcileBrowserSessionState,
  reconcileLocalJobState,
  reconcileLocalMissionAction,
  resolveMissionExecutionBackend,
} from "./mission-executor";
import { WorkMissionValidationError } from "./missions";

const NOW = "2026-08-28T12:00:00.000Z";

type StoredDocument = Record<string, unknown>;

class Snapshot {
  constructor(readonly id: string, private value?: StoredDocument) {}
  get exists() {
    return Boolean(this.value);
  }
  data() {
    return this.value ? structuredClone(this.value) : undefined;
  }
}

class Reference {
  constructor(readonly id: string, private docs: Map<string, StoredDocument>) {}
  async get() {
    return new Snapshot(this.id, this.docs.get(this.id));
  }
  async set(value: StoredDocument, options?: { merge?: boolean }) {
    const current = this.docs.get(this.id) ?? {};
    this.docs.set(
      this.id,
      structuredClone(options?.merge ? { ...current, ...value } : value)
    );
  }
}

class Collection {
  constructor(private docs: Map<string, StoredDocument>, private nextId: () => string) {}
  doc(id?: string) {
    return new Reference(id ?? this.nextId(), this.docs);
  }
}

class FakeFirestore {
  private counter = 0;
  private collections = new Map<string, Map<string, StoredDocument>>();
  collection(name: string) {
    let docs = this.collections.get(name);
    if (!docs) {
      docs = new Map();
      this.collections.set(name, docs);
    }
    return new Collection(docs, () => `doc_${++this.counter}`);
  }
  async read(collection: string, id: string) {
    return this.collection(collection).doc(id).get();
  }
  asFirestore() {
    return this as unknown as Firestore;
  }
}

const LOCAL_SCOPE = {
  localFolderIds: ["folder_mission_drafts"],
  allowedToolNames: ["writeFile", "listDirectory"],
  deviceId: "device_1",
};

test("backends are resolved from the action's own identity", () => {
  assert.equal(
    resolveMissionExecutionBackend({ tool_name: "writeFile", mcp_server_id: null }),
    "local_device"
  );
  assert.equal(
    resolveMissionExecutionBackend({ tool_name: "runBrowserTask", mcp_server_id: null }),
    "browser"
  );
  assert.equal(
    resolveMissionExecutionBackend({ tool_name: null, mcp_server_id: "mcp_1" }),
    "mcp"
  );
  assert.equal(
    resolveMissionExecutionBackend({ tool_name: "searchWeb", mcp_server_id: null }),
    "native"
  );
  assert.equal(isExternalMissionBackend("local_device"), true);
  assert.equal(isExternalMissionBackend("browser"), true);
  assert.equal(isExternalMissionBackend("native"), false);
});

test("a local action inside a granted folder is allowed", () => {
  const verdict = evaluateMissionLocalScope(
    {
      tool_name: "writeFile",
      parameters: {
        folderId: "folder_mission_drafts",
        path: "reports/draft.md",
        content: "hi",
      },
    },
    LOCAL_SCOPE
  );
  assert.equal(verdict.allowed, true);
});

test("local actions fail closed outside their folder, tool, or device scope", () => {
  assert.equal(
    evaluateMissionLocalScope(
      { tool_name: "writeFile", parameters: { folderId: "folder_private_keys" } },
      LOCAL_SCOPE
    ).allowed,
    false
  );
  assert.equal(
    evaluateMissionLocalScope(
      { tool_name: "runTerminalCommand", parameters: { folderId: "folder_mission_drafts" } },
      LOCAL_SCOPE
    ).allowed,
    false
  );
  assert.equal(
    evaluateMissionLocalScope(
      { tool_name: "writeFile", parameters: { folderId: "folder_mission_drafts" } },
      { ...LOCAL_SCOPE, deviceId: null }
    ).allowed,
    false
  );
  assert.equal(
    evaluateMissionLocalScope(
      { tool_name: "writeFile", parameters: { folderId: "folder_mission_drafts" } },
      { ...LOCAL_SCOPE, localFolderIds: [] }
    ).allowed,
    false
  );
});

test("a local action that names no granted folder is refused", () => {
  const verdict = evaluateMissionLocalScope(
    { tool_name: "writeFile", parameters: { path: "draft.md", content: "anything" } },
    LOCAL_SCOPE
  );
  assert.equal(verdict.allowed, false);
  assert.match(verdict.reason, /does not name a granted mission folder/);
});

test("a path cannot escape the granted folder", () => {
  const escapes = [
    "../../.ssh/id_rsa",
    "/etc/passwd",
    "C:\\Windows\\System32\\config",
    "\\\\server\\share\\secret",
    "reports\\..\\..\\outside.md",
    "reports/../../outside.md",
  ];
  for (const path of escapes) {
    assert.equal(
      isSafeRelativePath(path),
      false,
      `${path} must be refused`
    );
    assert.equal(
      evaluateMissionLocalScope(
        {
          tool_name: "writeFile",
          parameters: { folderId: "folder_mission_drafts", path },
        },
        LOCAL_SCOPE
      ).allowed,
      false
    );
  }
  assert.equal(isSafeRelativePath("reports/2026/draft.md"), true);
  assert.equal(isSafeRelativePath("  "), false);
});

test("a folder id that merely shares a prefix is outside scope", () => {
  const verdict = evaluateMissionLocalScope(
    {
      tool_name: "writeFile",
      parameters: { folderId: "folder_mission_drafts_private" },
    },
    LOCAL_SCOPE
  );
  assert.equal(verdict.allowed, false);
});

test("browser actions must name an in-scope destination", () => {
  const access = { browserAccess: "allowlist" as const, browserDomains: ["example.com"] };
  assert.equal(
    evaluateMissionBrowserScope(
      { parameters: { url: "https://example.com/apply" }, destination: null },
      access
    ).allowed,
    true
  );
  assert.equal(
    evaluateMissionBrowserScope(
      { parameters: { url: "https://elsewhere.test/apply" }, destination: null },
      access
    ).allowed,
    false
  );
  assert.equal(
    evaluateMissionBrowserScope({ parameters: {}, destination: null }, access).allowed,
    false
  );
  assert.equal(
    evaluateMissionBrowserScope(
      { parameters: { url: "http://localhost:3000/admin" }, destination: null },
      { browserAccess: "public_web", browserDomains: [] }
    ).allowed,
    false
  );
});

test("sensitive values are masked before leaving for a device", () => {
  const masked = maskMissionPayload({
    path: "/home/alice/rearvy-mission/report.md",
    password: "hunter2",
    api_key: "sk-live-1234567890",
    nested: { authorization: "Bearer abc", note: "keep me" },
  }) as Record<string, unknown>;
  assert.equal(masked.password, "[redacted]");
  assert.equal(masked.api_key, "[redacted]");
  assert.equal(
    (masked.nested as Record<string, unknown>).authorization,
    "[redacted]"
  );
  assert.equal((masked.nested as Record<string, unknown>).note, "keep me");
  assert.ok(!JSON.stringify(masked).includes("hunter2"));
});

test("queueing a local job leaves the action waiting, never completed", async () => {
  const fake = new FakeFirestore();
  const dispatch = await dispatchLocalMissionAction(fake.asFirestore(), {
    userId: "alice",
    missionId: "mission_1",
    cycleId: "cycle_1",
    actionId: "action_1",
    receiptId: "receipt_1",
    deviceId: "device_1",
    jobType: "desktop_workflow",
    parameters: { folderId: "folder_mission_drafts", path: "report.md", token: "secret-token" },
    toolName: "writeFile",
    now: NOW,
  });
  assert.equal(dispatch.disposition, "waiting_external");
  const stored = await fake.read("work_local_jobs", dispatch.jobId);
  const job = stored.data() as Record<string, unknown>;
  assert.equal(job.status, "queued");
  assert.equal(job.device_id, "device_1");
  const payload = job.payload as Record<string, unknown>;
  const parameters = payload.parameters as Record<string, unknown>;
  assert.equal(parameters.token, "[redacted]");
  assert.equal(payload.receipt_id, "receipt_1");
});

test("a duplicate dispatch reuses the in-flight job instead of running twice", async () => {
  const fake = new FakeFirestore();
  const input = {
    userId: "alice",
    missionId: "mission_1",
    cycleId: "cycle_1",
    actionId: "action_1",
    receiptId: "receipt_1",
    deviceId: "device_1",
    jobType: "desktop_workflow" as const,
    parameters: { folderId: "folder_mission_drafts", path: "report.md" },
    toolName: "writeFile",
    now: NOW,
  };
  const first = await dispatchLocalMissionAction(fake.asFirestore(), input);
  await fake
    .collection("work_local_jobs")
    .doc(first.jobId)
    .set({ status: "running" }, { merge: true });
  const second = await dispatchLocalMissionAction(fake.asFirestore(), input);
  assert.equal(second.jobId, first.jobId);
  const stored = await fake.read("work_local_jobs", first.jobId);
  assert.equal((stored.data() as Record<string, unknown>).status, "running");
});

test("only a terminal device status resolves the action", () => {
  assert.equal(
    reconcileLocalJobState({ status: "queued", result: null, error: null }).disposition,
    "waiting_external"
  );
  assert.equal(
    reconcileLocalJobState({ status: "running", result: null, error: null }).disposition,
    "waiting_external"
  );
  assert.equal(
    reconcileLocalJobState({ status: "completed", result: { ok: true }, error: null })
      .disposition,
    "completed"
  );
  assert.equal(
    reconcileLocalJobState({ status: "failed", result: null, error: "disk full" })
      .disposition,
    "failed"
  );
});

test("an interrupted job is a truthful failure, not a silent success", () => {
  const verdict = reconcileLocalJobState({
    status: "canceled",
    result: null,
    error: null,
  });
  assert.equal(verdict.disposition, "failed");
  assert.match(verdict.summary, /interrupted/);
});

test("an offline device keeps waiting until the deadline, then fails", () => {
  assert.equal(
    reconcileLocalJobState({ status: "queued", result: null, error: null }).disposition,
    "waiting_external"
  );
  assert.equal(
    reconcileLocalJobState(
      { status: "queued", result: null, error: null },
      { timedOut: true }
    ).disposition,
    "failed"
  );
});

test("a vanished job never reads as success", () => {
  assert.equal(reconcileLocalJobState(null).disposition, "waiting_external");
  assert.equal(
    reconcileLocalJobState(null, { timedOut: true }).disposition,
    "failed"
  );
});

test("device results are masked on the way back", () => {
  const verdict = reconcileLocalJobState({
    status: "completed",
    result: { path: "report.md", api_key: "sk-live-999" },
    error: null,
  });
  assert.equal(
    (verdict.output as Record<string, unknown>).api_key,
    "[redacted]"
  );
});

test("reconciling another user's job is refused", async () => {
  const fake = new FakeFirestore();
  await fake
    .collection("work_local_jobs")
    .doc("job_1")
    .set({ user_id: "mallory", status: "completed", result: null, error: null });
  await assert.rejects(
    () =>
      reconcileLocalMissionAction(fake.asFirestore(), {
        userId: "alice",
        jobId: "job_1",
      }),
    WorkMissionValidationError
  );
});

test("an open browser session is never reported as finished work", () => {
  const scope = { access: "allowlist" as const, domains: ["example.com"] };
  assert.equal(
    reconcileBrowserSessionState({ status: "starting" }, scope).disposition,
    "waiting_external"
  );
  assert.equal(
    reconcileBrowserSessionState({ status: "running" }, scope).disposition,
    "waiting_external"
  );
  assert.equal(
    reconcileBrowserSessionState(
      { status: "succeeded", finalUrl: "https://example.com/done" },
      scope
    ).disposition,
    "completed"
  );
});

test("a session that navigated outside the allowlist fails closed", () => {
  const verdict = reconcileBrowserSessionState(
    { status: "succeeded", finalUrl: "https://elsewhere.test/confirm" },
    { access: "allowlist", domains: ["example.com"] }
  );
  assert.equal(verdict.disposition, "failed");
  assert.match(verdict.error ?? "", /allowlist/);
});

test("an ambiguous browser session times out rather than retrying blind", () => {
  const scope = { access: "public_web" as const, domains: [] };
  assert.equal(
    reconcileBrowserSessionState({ status: "running" }, scope, { timedOut: true })
      .disposition,
    "failed"
  );
  assert.equal(
    reconcileBrowserSessionState(null, scope, { timedOut: true }).disposition,
    "failed"
  );
});
