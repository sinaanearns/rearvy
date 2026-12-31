import assert from "node:assert/strict";
import test from "node:test";

import {
  getActiveWorkspaceMode,
  workspaceModeOptions,
} from "./workspace-mode-options";

test("offers Chat and Apps as the topbar workspace modes", () => {
  assert.deepEqual(
    workspaceModeOptions.map(({ id, label, href }) => ({ id, label, href })),
    [
      { id: "chat", label: "Chat", href: "/chat" },
      { id: "apps", label: "Apps", href: "/apps" },
    ],
  );
});

test("marks Apps active inside the approved Apps catalog", () => {
  assert.equal(getActiveWorkspaceMode("/apps", null), "apps");
  assert.equal(getActiveWorkspaceMode("/apps", "anything"), "apps");
  assert.equal(getActiveWorkspaceMode("/apps/glims", null), "apps");
});

test("marks Chat active on chat routes", () => {
  assert.equal(getActiveWorkspaceMode("/chat", null), "chat");
  assert.equal(getActiveWorkspaceMode("/chat/new", null), "chat");
  assert.equal(getActiveWorkspaceMode("/projects/abc/chat/xyz", null), "chat");
});

test("leaves both modes inactive outside chat and Apps", () => {
  assert.equal(getActiveWorkspaceMode("/work", null), null);
  assert.equal(getActiveWorkspaceMode("/insights", null), null);
  assert.equal(getActiveWorkspaceMode("/workspace", null), null);
  assert.equal(getActiveWorkspaceMode(null, null), null);
});
