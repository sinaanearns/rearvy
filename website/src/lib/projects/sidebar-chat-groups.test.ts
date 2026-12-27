import assert from "node:assert/strict";
import test from "node:test";
import { groupSidebarChatsByProject } from "./sidebar-chat-groups";

test("project chats are grouped and unassigned chats remain separate", () => {
  const result = groupSidebarChatsByProject(
    [
      { id: "one", project_id: "project-a" },
      { id: "two", project_id: null },
      { id: "three", project_id: "project-b" },
    ],
    [{ id: "project-a" }, { id: "project-b" }]
  );

  assert.deepEqual(result.chatsByProject.get("project-a"), [
    { id: "one", project_id: "project-a" },
  ]);
  assert.deepEqual(result.chatsByProject.get("project-b"), [
    { id: "three", project_id: "project-b" },
  ]);
  assert.deepEqual(result.unassignedChats, [{ id: "two", project_id: null }]);
});

test("a chat remains visible when its referenced project is unavailable", () => {
  const chat = { id: "orphaned", project_id: "missing-project" };
  const result = groupSidebarChatsByProject([chat], []);

  assert.deepEqual(result.unassignedChats, [chat]);
});
