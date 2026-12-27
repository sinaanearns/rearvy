import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";

import { loadSlaveRail, withDom } from "./slave-test-support";
import type { Slave } from "./slave-api";

const make = (id: string, name: string, extra: Partial<Slave> = {}) =>
  ({ id, name, title: "", avatar_seed: id, is_default: false, pinned_at: null, hidden_at: null, retired_at: null, ...extra }) as unknown as Slave;
const status = () => ({ state: "idle", label: "Ready" }) as never;

const baseProps = {
  slaves: [make("main", "Rearvy", { is_default: true }), make("aro", "Aro")],
  selectedId: null,
  view: "roster" as const,
  statusOf: status,
  pendingApprovals: 0,
  onOpen: () => undefined,
  onCreate: () => undefined,
};

test("the sidebar can be closed from the rail only when the page allows it", async () => {
  const { SlaveRosterRail } = loadSlaveRail();
  await withDom(async ({ document, render }) => {
    await render(createElement(SlaveRosterRail, { ...baseProps, onNavigate: () => undefined }));
    assert.equal(document.querySelector('[aria-label="Close sidebar"]'), null, "no close button on a narrow screen's sheet");
  });
  await withDom(async ({ document, render }) => {
    let closed = 0;
    await render(createElement(SlaveRosterRail, { ...baseProps, onNavigate: () => undefined, onCollapse: () => { closed += 1; } }));
    const close = document.querySelector('[aria-label="Close sidebar"]') as unknown as HTMLButtonElement;
    await act(async () => { close.click(); });
    assert.equal(closed, 1);
  });
});
