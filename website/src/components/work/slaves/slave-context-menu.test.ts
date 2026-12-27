import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";

import { loadSlaveRail, withDom } from "./slave-test-support";
import { menuPosition } from "./slave-context-menu";
import type { Slave } from "./slave-api";

const make = (id: string, name: string, extra: Partial<Slave> = {}) =>
  ({ id, name, title: "", avatar_seed: id, is_default: false, pinned_at: null, hidden_at: null, retired_at: null, ...extra }) as unknown as Slave;
const status = () => ({ state: "idle", label: "Ready" }) as never;

test("the menu opens at the pointer but never partly off the window", () => {
  assert.deepEqual(menuPosition({ x: 100, y: 120 }, { width: 1000, height: 800 }), { left: 100, top: 120 });
  assert.deepEqual(menuPosition({ x: 990, y: 790 }, { width: 1000, height: 800 }), { left: 1000 - 220 - 8, top: 800 - 48 - 8 });
  assert.deepEqual(menuPosition({ x: -50, y: -50 }, { width: 1000, height: 800 }), { left: 8, top: 8 });
});

test("right-clicking a worker offers Delete, which hands that worker to the caller and closes the menu", async () => {
  const { SlaveRosterRail } = loadSlaveRail();
  await withDom(async ({ document, window, render }) => {
    const deleted: string[] = [];
    const slaves = [make("main", "Rearvy", { is_default: true }), make("aro", "Aro"), make("j", "j")];
    await render(createElement(SlaveRosterRail, {
      slaves, selectedId: null, view: "roster", statusOf: status, pendingApprovals: 0,
      onOpen: () => undefined, onNavigate: () => undefined, onCreate: () => undefined,
      onDelete: (slave: Slave) => deleted.push(slave.id),
    }));
    assert.equal(document.querySelector('[role="menu"]'), null, "nothing until you right-click");

    const aro = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Aro"))!;
    await act(async () => { aro.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })); });
    const menu = document.querySelector('[role="menu"]');
    assert.ok(menu, "the menu opens");
    assert.match(menu!.textContent ?? "", /Delete Aro/);

    await act(async () => { (menu!.querySelector('[role="menuitem"]') as unknown as HTMLButtonElement).click(); });
    assert.deepEqual(deleted, ["aro"]);
    assert.equal(document.querySelector('[role="menu"]'), null, "the menu closes");
  });
});

test("every worker, the main one included, can be deleted, Escape closes the menu, and the Menu key opens it without a mouse", async () => {
  const { SlaveRosterRail } = loadSlaveRail();
  await withDom(async ({ document, window, render }) => {
    const deleted: string[] = [];
    await render(createElement(SlaveRosterRail, {
      slaves: [make("main", "Rearvy", { is_default: true }), make("aro", "Aro")], selectedId: null, view: "roster", statusOf: status,
      pendingApprovals: 0, onOpen: () => undefined, onNavigate: () => undefined, onCreate: () => undefined,
      onDelete: (slave: Slave) => deleted.push(slave.id),
    }));
    const row = (name: string) => [...document.querySelectorAll("button")].find((button) => button.textContent?.includes(name))!;

    await act(async () => { row("Rearvy").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
    const item = document.querySelector('[role="menuitem"]') as unknown as HTMLButtonElement;
    assert.equal(item.disabled, false);
    assert.match(item.textContent ?? "", /Delete Rearvy/);
    await act(async () => { item.click(); });
    assert.deepEqual(deleted, ["main"]);

    await act(async () => { row("Rearvy").dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })); });
    await act(async () => { document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    assert.equal(document.querySelector('[role="menu"]'), null, "Escape closes it");

    await act(async () => { row("Aro").dispatchEvent(new window.KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true })); });
    assert.match(document.querySelector('[role="menu"]')?.textContent ?? "", /Delete Aro/);
  });
});

test("without a delete handler there is no menu at all", async () => {
  const { SlaveRosterRail } = loadSlaveRail();
  await withDom(async ({ document, window, render }) => {
    await render(createElement(SlaveRosterRail, {
      slaves: [make("aro", "Aro")], selectedId: null, view: "roster", statusOf: status, pendingApprovals: 0,
      onOpen: () => undefined, onNavigate: () => undefined, onCreate: () => undefined,
    }));
    const row = [...document.querySelectorAll("button")].find((button) => button.textContent?.includes("Aro"))!;
    await act(async () => { row.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    assert.equal(document.querySelector('[role="menu"]'), null);
  });
});
