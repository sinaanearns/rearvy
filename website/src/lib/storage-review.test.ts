import test from "node:test";
import assert from "node:assert/strict";
import { reviewStoredMemories } from "./storage-review";

test("cleanup keeps business facts, profile snapshots and explicit memories; only obvious noise is eligible", () => {
  const record = (id: string, content: string, extra = {}) => ({ id, data: { user_id: "u", content, ...extra } });
  const candidates = reviewStoredMemories([
    record("log", "Browser evidence log: page title: home"),
    record("explicit", "Browser evidence log: user asked to remember", { tags: ["explicit-memory"] }),
    record("fact", "Our company sells paper"), record("copy", "our company sells paper"),
    record("project", "Our company sells paper", { project_id: "p" }),
    record("foreign", "Our company sells paper", { user_id: "v" }),
    record("secret", "password: hunter2"),
    { id: "profile", data: { entries: [{ value: "VS Code" }] } },
  ]);
  assert.deepEqual(candidates, [
    { id: "fact", reason: "duplicate", archive: false },
    { id: "log", reason: "execution_log", archive: true },
    { id: "secret", reason: "credential_review", archive: false },
  ]);
});
