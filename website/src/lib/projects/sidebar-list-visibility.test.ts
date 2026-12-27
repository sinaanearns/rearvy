import assert from "node:assert/strict";
import test from "node:test";
import { getVisibleSidebarItems, SIDEBAR_PREVIEW_LIMIT } from "./sidebar-list-visibility";

test("sidebar lists preview five items and reveal the rest when expanded", () => {
  const items = Array.from({ length: SIDEBAR_PREVIEW_LIMIT + 2 }, (_, index) => index + 1);

  assert.deepEqual(getVisibleSidebarItems(items, false), [1, 2, 3, 4, 5]);
  assert.deepEqual(getVisibleSidebarItems(items, true), items);
});

test("sidebar list visibility preserves short and empty lists", () => {
  assert.deepEqual(getVisibleSidebarItems(["one", "two"], false), ["one", "two"]);
  assert.deepEqual(getVisibleSidebarItems([], true), []);
});
