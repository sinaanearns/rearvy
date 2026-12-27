import assert from "node:assert/strict";
import test from "node:test";

import { shouldShowNewChat, showsSidebar } from "./sidebar-visibility";

test("keeps the sidebar available across the workspace", () => {
  assert.equal(showsSidebar(), true);
});

test("keeps New Chat available across the workspace", () => {
  assert.equal(shouldShowNewChat(), true);
});
