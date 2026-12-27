import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, useReducer } from "react";
import type { HTMLButtonElement as TestButton } from "happy-dom";
import { initialNotchState, type NotchState } from "@/lib/voice/notch/notch-state";
import { selectIslandActivity } from "@/lib/voice/notch/island/island-activity";
import { initialIslandUiState, islandUiReducer } from "@/lib/voice/notch/island/island-state";
import { approvalAdapter } from "@/lib/voice/notch/island/island-sources";
import type { NotchHandlers } from "./notch-overlay";
import { loadNotchComponents, withDom } from "./notch-test-support";
import { ClipboardDictationButton } from "../clipboard-dictation-button";

const { icons: { MariaOrbButton }, island: { IslandPanel } } = loadNotchComponents();

test("the red dot starts on the third click, turns light red, and stops on one click", async () => {
  await withDom(async ({ document, window, render }) => {
    let toggles = 0;
    const onToggle = () => { toggles += 1; };
    await render(createElement(ClipboardDictationButton, { active: false, disabled: false, onToggle }));
    const button = document.querySelector("button")!;
    const click = async (detail: number) => {
      await act(async () => { button.dispatchEvent(new window.MouseEvent("click", { bubbles: true, detail })); });
    };
    assert.match(button.firstElementChild!.className, /bg-red-500/);
    await click(1);
    await click(2);
    assert.equal(toggles, 0);
    await click(3);
    assert.equal(toggles, 1);

    await render(createElement(ClipboardDictationButton, { active: true, disabled: false, onToggle }));
    assert.equal(button.getAttribute("aria-label"), "Stop and copy dictation");
    assert.match(button.firstElementChild!.className, /bg-red-300/);
    await click(1);
    assert.equal(toggles, 2);

    await render(createElement(ClipboardDictationButton, { active: false, disabled: false, onToggle }));
    await click(0);
    assert.equal(toggles, 3, "Keyboard activation can start without a pointer gesture");
  });
});

test("an urgent alert fills the Maria button red and opens review without starting voice", async () => {
  await withDom(async ({ document, render }) => {
    let reviewed = 0;
    let voiceClicks = 0;
    const onClick = () => { voiceClicks += 1; };
    const onUrgentClick = () => { reviewed += 1; };
    await render(createElement(MariaOrbButton, { active: false, disabled: true, onClick, onUrgentClick }));
    const button = document.querySelector("button")!;
    assert.match(button.className, /bg-red-600/);
    assert.equal(button.getAttribute("aria-label"), "Review urgent Maria alert");
    assert.equal(button.disabled, false);
    await act(async () => { button.click(); });
    assert.equal(reviewed, 1);
    assert.equal(voiceClicks, 0);

    await render(createElement(MariaOrbButton, { active: true, onClick, onUrgentClick }));
    assert.equal(button.getAttribute("aria-label"), "Stop Maria");
    await act(async () => { button.click(); });
    assert.equal(voiceClicks, 1);

    await render(createElement(MariaOrbButton, { active: false, onClick }));
    assert.doesNotMatch(button.className, /bg-red-600/);
  });
});

test("the globe is a focusable start/stop button and stays stoppable during connection or work", async () => {
  await withDom(async ({ document, render }) => {
    let clicks = 0;
    const onClick = () => { clicks += 1; };
    await render(createElement(MariaOrbButton, { active: false, onClick }));
    let button = document.querySelector("button")!;
    assert.equal(button.type, "button");
    assert.equal(button.getAttribute("aria-label"), "Start Maria");
    assert.equal(button.getAttribute("aria-pressed"), "false");
    button.focus();
    assert.equal(document.activeElement, button);
    await act(async () => { button.click(); });
    assert.equal(clicks, 1);

    for (const state of ["listening", "thinking", "speaking"] as const) {
      await render(createElement(MariaOrbButton, { active: true, disabled: true, state, onClick }));
      button = document.querySelector("button")!;
      assert.equal(button.getAttribute("aria-label"), "Stop Maria");
      assert.equal(button.getAttribute("aria-pressed"), "true");
      assert.equal(button.disabled, false, "A busy state must not remove the stop control");
      await act(async () => { button.click(); });
    }
    assert.equal(clicks, 4);
  });
});

test("dictation blocks starting Maria without invoking her voice handler", async () => {
  await withDom(async ({ document, render }) => {
    let clicks = 0;
    await render(createElement(MariaOrbButton, { active: false, disabled: true, onClick: () => { clicks += 1; } }));
    const button = document.querySelector("button")!;
    assert.equal(button.disabled, true);
    await act(async () => { button.click(); });
    assert.equal(clicks, 0);
  });
});

test("Maria's island retains the globe control and keeps approval actions separate", async () => {
  await withDom(async ({ document, render }) => {
    let toggles = 0;
    let approvals = 0;
    const noop = () => {};
    const handlers: NotchHandlers = {
      onToggleMaria: () => { toggles += 1; },
      onConfirm: () => { approvals += 1; },
      onSendEmail: noop, onSaveDraft: noop, onDecline: noop, onDiscardCard: noop,
      onOpenFile: noop, onOpenEmail: noop, onOpenLink: noop,
    };
    const state: NotchState = {
      ...initialNotchState, open: true,
      cards: [{
        kind: "approval", id: "card-1", approvalId: "approval-1", toolName: "test_action",
        title: "Review this action", lines: ["Waiting for you"], status: "pending", message: null,
      }],
    };
    const now = Date.now();
    const activities = approvalAdapter.derive({ cards: state.cards }, { now, userId: "u1" });
    for (const status of ["listening", "thinking", "speaking", "idle"] as const) {
      await render(createElement(IslandPanel, {
        selection: selectIslandActivity(activities, null, now),
        ui: { expanded: true, listOpen: false, pinnedId: null, focus: false },
        dispatchUi: () => {}, now,
        notch: { ...state, status }, handlers,
        island: { onAction: noop, onOpenEvidence: noop }, controls: null,
        shortcutLabel: "Ctrl + Win", mariaActive: status !== "idle", mariaDisabled: false, restingLabel: "Ready when you are.",
      }));
      const label = status === "idle" ? "Start Maria" : "Stop Maria";
      const button = Array.from(document.querySelectorAll<TestButton>("button")).find(item => item.getAttribute("aria-label") === label)!;
      assert.ok(button, `The globe is available in the ${status} island`);
      await act(async () => { button.click(); });
      assert.match(document.body.textContent, /Review this action/);
      assert.equal(approvals, 0, "Clicking Maria must never approve a waiting action");
    }
    assert.equal(toggles, 4);
  });
});
