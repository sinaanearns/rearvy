import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement, useReducer, type ReactNode } from "react";
import type { HTMLElement as TestElement } from "happy-dom";
import { initialNotchState, type NotchState } from "@/lib/voice/notch/notch-state";
import type { NotchCard } from "@/lib/voice/notch/notch-cards";
import { selectIslandActivity, type IslandActivity } from "@/lib/voice/notch/island/island-activity";
import { initialIslandUiState, islandUiReducer, type IslandUiState } from "@/lib/voice/notch/island/island-state";
import { approvalAdapter } from "@/lib/voice/notch/island/island-sources";
import type { NotchHandlers } from "./notch-overlay";
import { fireEvent, loadNotchComponents, withDom } from "./notch-test-support";

const { island: { IslandPanel } } = loadNotchComponents();

const NOW = Date.parse("2026-10-03T12:00:00Z");
const noop = () => {};
const handlers = (overrides: Partial<NotchHandlers> = {}): NotchHandlers => ({
  onToggleMaria: noop, onSendEmail: noop, onSaveDraft: noop, onConfirm: noop, onDecline: noop, onDiscardCard: noop,
  onOpenFile: noop, onOpenEmail: noop, onOpenLink: noop, ...overrides,
});

function activity(partial: Partial<IslandActivity> & Pick<IslandActivity, "id" | "kind" | "title">): IslandActivity {
  return {
    source: "work", owner: { scope: "account", userId: "u1" }, status: "active", detail: null, actions: [],
    updatedAt: NOW, evidence: [], ...partial,
  };
}

const approvalCard: NotchCard = {
  kind: "approval", id: "card-1", approvalId: "a-1", toolName: "slack_send", title: "Send this Slack message",
  lines: ["#sales: Quote attached"], status: "pending", message: null,
};

type HarnessProps = {
  activities: IslandActivity[];
  notch?: NotchState;
  initial?: Partial<IslandUiState>;
  onAction?: (activity: IslandActivity, action: string) => void;
  onOpenEvidence?: (activity: IslandActivity, id: string) => void;
  onConfirm?: () => void;
  uiLog?: IslandUiState[];
  now?: number;
};

/** The panel is controlled, exactly as the dock drives it. */
function Harness(props: HarnessProps): ReactNode {
  const [ui, dispatchUi] = useReducer(islandUiReducer, { ...initialIslandUiState, ...props.initial });
  props.uiLog?.push(ui);
  const now = props.now ?? NOW;
  return createElement(IslandPanel, {
    selection: selectIslandActivity(props.activities, ui.pinnedId, now),
    ui, dispatchUi, now,
    notch: props.notch ?? initialNotchState,
    handlers: handlers({ onConfirm: props.onConfirm ?? noop }),
    island: { onAction: props.onAction ?? noop, onOpenEvidence: props.onOpenEvidence ?? noop },
    controls: createElement("button", { type: "button", "aria-label": "Open Rearvy" }, "chat"),
    shortcutLabel: "Ctrl + Win", mariaActive: false, mariaDisabled: false, restingLabel: "Ready when you are.",
  });
}

const buttonByText = (document: Document, text: RegExp) =>
  Array.from(document.querySelectorAll("button")).find((b) => text.test((b as unknown as TestElement).textContent ?? "")) as unknown as TestElement | undefined;
type Document = import("happy-dom").Window["document"];

test("compact: one line about the main activity, the existing controls on the right, nothing expanded", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, { activities: [activity({ id: "work:1", kind: "ai-work", title: "Preparing your report", progress: { kind: "steps", current: 3, total: 5 } })] }));
    const centre = buttonByText(document, /Preparing your report/)!;
    assert.equal(centre.getAttribute("aria-label"), "Preparing your report · 3 of 5 steps");
    assert.match(centre.textContent!, /Preparing your report/);
    assert.match(centre.textContent!, /3 of 5 steps/, "progress is on the second line, not cut off");
    assert.equal(centre.getAttribute("aria-expanded"), "false");
    assert.ok(document.querySelector("[aria-label='Open Rearvy']"), "existing controls stay on the right");
    assert.equal(document.querySelector("[role='region']"), null);
  });
});

test("an idle island with nothing to show reads 'Ready when you are.'", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, { activities: [] }));
    assert.match(document.body.textContent, /Ready when you are\./);
  });
});

test("clicking the centre expands; Escape collapses; work is never stopped by collapsing", async () => {
  await withDom(async ({ document, window, render }) => {
    const actions: string[] = [];
    await render(createElement(Harness, {
      onAction: (_a, id) => actions.push(id),
      activities: [activity({ id: "work:1", kind: "ai-work", title: "Preparing your report", steps: [{ label: "Collect invoices", state: "done" }, { label: "Summarise suppliers", state: "current" }], actions: [{ id: "pause", label: "Pause" }, { id: "stop", label: "Stop" }] })],
    }));
    const centre = buttonByText(document, /Preparing your report/)!;
    await act(async () => { centre.click(); });
    assert.equal(centre.getAttribute("aria-expanded"), "true");
    assert.match(document.body.textContent, /Summarise suppliers/);
    assert.match(document.body.textContent, /Collect invoices/);
    assert.ok(buttonByText(document, /^Pause$/) && buttonByText(document, /^Stop$/), "supported controls are offered");

    await act(async () => { fireEvent(window, document, "KeyboardEvent", "keydown", { key: "Escape" }); });
    assert.equal(centre.getAttribute("aria-expanded"), "false");
    assert.doesNotMatch(document.body.textContent, /Summarise suppliers/);
    assert.deepEqual(actions, [], "collapsing issued no Stop or Pause");
  });
});

test("clicking outside collapses without stopping anything", async () => {
  await withDom(async ({ document, window, render }) => {
    const actions: string[] = [];
    await render(createElement(Harness, {
      onAction: (_a, id) => actions.push(id),
      activities: [activity({ id: "work:1", kind: "ai-work", title: "Working", detail: "Collecting records", actions: [{ id: "stop", label: "Stop" }] })],
      initial: { expanded: true },
    }));
    assert.match(document.body.textContent, /Collecting records/);
    await act(async () => { fireEvent(window, document.body, "Event", "pointerdown"); });
    assert.doesNotMatch(document.body.textContent, /Collecting records/);
    assert.deepEqual(actions, []);
  });
});

test("a pending approval survives collapse and its existing controls only act when pressed", async () => {
  await withDom(async ({ document, render }) => {
    let approvals = 0;
    const notch: NotchState = { ...initialNotchState, cards: [approvalCard] };
    const activities = approvalAdapter.derive({ cards: notch.cards }, { now: NOW, userId: "u1" });
    await render(createElement(Harness, { activities, notch, onConfirm: () => { approvals += 1; } }));
    const centre = buttonByText(document, /Your approval is needed/)!;
    assert.ok(centre, "compact view says an approval is needed");
    await act(async () => { centre.click(); });
    assert.match(document.body.textContent, /Send this Slack message/);
    await act(async () => { centre.click(); });
    assert.doesNotMatch(document.body.textContent, /Send this Slack message/);
    assert.match(document.body.textContent, /Your approval is needed/, "still waiting after collapse");
    await act(async () => { centre.click(); });
    assert.match(document.body.textContent, /Send this Slack message/, "and available again");
    assert.equal(approvals, 0, "expanding and collapsing never approves");
    const approve = buttonByText(document, /Approve/)!;
    await act(async () => { approve.click(); });
    assert.equal(approvals, 1, "the existing approval control still works");
  });
});

test("several activities: +N badge opens the list; selecting an item pins it", async () => {
  await withDom(async ({ document, render }) => {
    const log: IslandUiState[] = [];
    await render(createElement(Harness, {
      uiLog: log,
      activities: [
        activity({ id: "dictation:session", kind: "dictation", source: "dictation", title: "Recording", clock: { elapsedMs: 18_000, asOf: NOW, running: true } }),
        activity({ id: "work:1", kind: "ai-work", title: "Preparing your report", progress: { kind: "steps", current: 3, total: 5 } }),
        activity({ id: "media:session", kind: "media", source: "media", title: "Blue in Green", detail: "Miles Davis" }),
      ],
    }));
    assert.match(document.body.textContent, /Recording/);
    assert.match(document.body.textContent, /00:18/);
    const badge = document.querySelector("[aria-label='2 more activities']")!;
    assert.equal(badge.textContent, "+2");
    await act(async () => { (badge as unknown as TestElement).click(); });
    const items = Array.from(document.querySelectorAll("ul[aria-label='Active now'] button"));
    assert.equal(items.length, 3);
    assert.equal(items[0].getAttribute("aria-current"), "true");
    await act(async () => { (items[2] as unknown as TestElement).click(); });
    assert.match(document.querySelector("[aria-expanded]")!.getAttribute("aria-label") ?? "", /Blue in Green/);
    assert.equal(log.at(-1)!.pinnedId, "media:session");
    assert.equal(log.at(-1)!.listOpen, false);
    assert.match(document.body.textContent, /Pinned|Previous|Next|Miles Davis/);
  });
});

test("arrow keys move through the active list", async () => {
  await withDom(async ({ document, window, render }) => {
    await render(createElement(Harness, {
      initial: { expanded: true, listOpen: true },
      activities: [
        activity({ id: "work:1", kind: "ai-work", title: "One" }),
        activity({ id: "media:session", kind: "media", source: "media", title: "Two" }),
        activity({ id: "alert:s", kind: "suggestion", source: "alert", title: "Three", suggestion: undefined }),
      ],
    }));
    const list = document.querySelector("ul[aria-label='Active now']")!;
    const items = Array.from(list.querySelectorAll("button")) as unknown as TestElement[];
    items[0].focus();
    const press = async (key: string) => act(async () => { fireEvent(window, list, "KeyboardEvent", "keydown", { key }); });
    await press("ArrowDown");
    assert.equal(document.activeElement, items[1]);
    await press("ArrowDown");
    await press("ArrowDown");
    assert.equal(document.activeElement, items[0], "wraps around");
    await press("ArrowUp");
    assert.equal(document.activeElement, items[2]);
  });
});

test("long text stays on one line in the compact view and is fully readable when expanded", async () => {
  await withDom(async ({ document, render }) => {
    const long = "Supplier registration documents for the Northern Region onboarding programme need your review before Friday";
    await render(createElement(Harness, { activities: [activity({ id: "alert:1", kind: "suggestion", source: "alert", title: long, detail: long, suggestion: { key: "k", fingerprint: "f", why: long, observed: [], hypotheses: [], checked: [], nextStep: long } })] }));
    const centre = buttonByText(document, /Supplier registration/)!;
    assert.equal(centre.getAttribute("title"), long, "the full text is the tooltip");
    assert.match(centre.querySelector("span span")!.className, /truncate/);
    await act(async () => { centre.click(); });
    const region = document.querySelector("[role='region']")!;
    assert.match(region.textContent!, new RegExp(long.slice(0, 40)), "the full title is readable once expanded");
    assert.match(region.querySelector("p")!.className, /break-words/);
  });
});

test("reduced motion: pulsing indicators opt out", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, { activities: [activity({ id: "dictation:session", kind: "dictation", source: "dictation", title: "Recording", clock: { elapsedMs: 0, asOf: NOW, running: true } })], initial: { expanded: true } }));
    const pulsing = Array.from(document.querySelectorAll("[class*='animate-pulse']"));
    assert.ok(pulsing.length > 0);
    for (const element of pulsing) assert.match(element.className, /motion-reduce:animate-none/);
  });
});

test("without real progress there is no progress bar and no percentage, only the step and elapsed time", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "computer-task:s", kind: "ai-work", source: "computer-task", title: "Working on your computer", steps: [{ label: "Opening the supplier portal", state: "current" }], clock: { elapsedMs: 65_000, asOf: NOW, running: true } })],
    }));
    assert.equal(document.querySelector("[role='progressbar']"), null);
    assert.doesNotMatch(document.body.textContent, /%/);
    assert.match(document.body.textContent, /Opening the supplier portal/);
    assert.match(document.body.textContent, /Running for 01:05/);
  });
});

test("real percentage progress is exposed to assistive technology", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "update:download", kind: "download", source: "update", title: "Downloading update", progress: { kind: "percent", percent: 68 } })],
    }));
    const bar = document.querySelector("[role='progressbar']")!;
    assert.equal(bar.getAttribute("aria-valuenow"), "68");
    assert.equal(bar.getAttribute("aria-valuetext"), "68%");
  });
});

test("stale cloud information says so, in the compact line and when expanded", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "work:1", kind: "ai-work", title: "Preparing your report", updatedAt: NOW - 20 * 60_000, staleAfterMs: 10 * 60_000, detail: "Collecting records" })],
    }));
    assert.equal(buttonByText(document, /Preparing your report/)!.getAttribute("aria-label"), "Preparing your report · out of date");
    assert.match(document.body.textContent, /may be out of date/);
  });
});

const suggestion: IslandActivity = activity({
  id: "alert:a1", kind: "suggestion", source: "alert", status: "waiting",
  title: "Supplier documents need review", detail: "Registration document missing from the records checked.",
  actions: [{ id: "review", label: "Review", primary: true }, { id: "start", label: "Start" }, { id: "later", label: "Later" }, { id: "dismiss", label: "Dismiss" }],
  evidence: [{ id: "e1", kind: "email", label: "Supplier onboarding email", href: "/chat/c1", source: "Gmail" }],
  suggestion: {
    key: "supplier:acme", fingerprint: "f1", why: "Onboarding needs the registration document.",
    observed: ["No registration document in the records checked"], hypotheses: ["It may have been shared through another channel"],
    checked: ["Gmail: 12 messages", "Drive: Suppliers folder"], nextStep: "Ask the supplier to send it.",
  },
});

test("a suggestion separates what was observed from what is only a guess, lists sources, and offers Review, Start, Later, Dismiss", async () => {
  await withDom(async ({ document, render }) => {
    const opened: string[] = [];
    const actions: string[] = [];
    await render(createElement(Harness, {
      initial: { expanded: true }, activities: [suggestion],
      onOpenEvidence: (_a, id) => opened.push(id), onAction: (_a, id) => actions.push(id),
    }));
    const text = document.body.textContent;
    assert.match(text, /Observed[\s\S]*No registration document in the records checked/);
    assert.match(text, /Possible explanations, not confirmed[\s\S]*another channel/);
    assert.match(text, /Records checked[\s\S]*Gmail: 12 messages/);
    assert.match(text, /Suggested next step[\s\S]*Ask the supplier/);
    assert.doesNotMatch(text, /untrustworthy|fraud|suspicious/i, "a missing record is never turned into an accusation");
    await act(async () => { buttonByText(document, /Supplier onboarding email/)!.click(); });
    assert.deepEqual(opened, ["e1"]);
    for (const label of ["Review", "Start", "Later", "Dismiss"]) {
      await act(async () => { buttonByText(document, new RegExp(`^${label}$`))!.click(); });
    }
    assert.deepEqual(actions, ["review", "start", "later", "dismiss"]);
  });
});

test("Review is hidden when there is no source to open", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, { initial: { expanded: true }, activities: [{ ...suggestion, evidence: [] }] }));
    assert.equal(buttonByText(document, /^Review$/), undefined);
    assert.ok(buttonByText(document, /^Dismiss$/));
  });
});

test("media: shows track details and only the controls the app supports", async () => {
  await withDom(async ({ document, render }) => {
    const actions: string[] = [];
    await render(createElement(Harness, {
      initial: { expanded: true }, onAction: (_a, id) => actions.push(id),
      activities: [activity({ id: "media:session", kind: "media", source: "media", status: "paused", title: "Blue in Green", detail: "Miles Davis",
        actions: [{ id: "play-pause", label: "Play" }, { id: "next", label: "Next" }], owner: { scope: "device" } })],
    }));
    assert.match(document.body.textContent, /Miles Davis/);
    assert.equal(document.querySelector("[aria-label='Previous track']"), null, "unsupported control is absent");
    await act(async () => { (document.querySelector("[aria-label='Play']") as unknown as TestElement).click(); });
    await act(async () => { (document.querySelector("[aria-label='Next track']") as unknown as TestElement).click(); });
    assert.deepEqual(actions, ["play-pause", "next"]);
  });
});

test("media: cover art sits to the right of the track, and a broken image disappears", async () => {
  await withDom(async ({ document, window, render }) => {
    const artwork = `data:image/jpeg;base64,/9j/${"A".repeat(40)}`;
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "media:session", kind: "media", source: "media", title: "Tum Ho Toh", detail: "Vishal Mishra", artwork,
        actions: [{ id: "play-pause", label: "Pause" }], owner: { scope: "device" } })],
    }));
    const image = document.querySelector("img[src^='data:image/jpeg']") as unknown as TestElement;
    assert.ok(image, "cover art is rendered");
    assert.equal(image.getAttribute("alt"), "", "decorative: the title already names the track");
    const row = image.parentElement!;
    assert.ok(row.firstElementChild !== image, "the art follows the text, so it is on the right");
    assert.match(row.firstElementChild!.textContent ?? "", /Tum Ho Toh/);
    assert.ok(document.querySelector("[aria-label='Pause']"), "controls are still there");
    await act(async () => { fireEvent(window, image, "Event", "error"); });
    assert.equal(document.querySelector("img"), null, "a failed image leaves no broken icon");
    assert.match(document.body.textContent, /Tum Ho Toh/);
  });
});

test("a long media or reminder title is printed once when expanded, not above and inside the card", async () => {
  await withDom(async ({ document, render }) => {
    const title = "RBI Settlement of Deceased Claims Assamese";
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "media:session", kind: "media", source: "media", title, detail: "Reserve Bank of India", owner: { scope: "device" } })],
    }));
    const region = document.querySelector("[role='region']")!;
    assert.equal((region.textContent!.match(/RBI Settlement of Deceased Claims Assamese/g) ?? []).length, 1);
  });
  await withDom(async ({ document, render }) => {
    const title = "Supplier call with the Mumbai team about the quote";
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "reminder:1", kind: "reminder", source: "reminder", title, dueAt: NOW + 600_000, owner: { scope: "device" } })],
    }));
    const region = document.querySelector("[role='region']")!;
    assert.equal((region.textContent!.match(/Supplier call with the Mumbai team about the quote/g) ?? []).length, 1);
  });
});

test("media without cover art renders exactly as before", async () => {
  await withDom(async ({ document, render }) => {
    await render(createElement(Harness, {
      initial: { expanded: true },
      activities: [activity({ id: "media:session", kind: "media", source: "media", title: "Blue in Green", owner: { scope: "device" } })],
    }));
    assert.equal(document.querySelector("img"), null);
  });
});

test("voice: transcript, reply and a Stop control", async () => {
  await withDom(async ({ document, render }) => {
    const actions: string[] = [];
    await render(createElement(Harness, {
      initial: { expanded: true }, onAction: (_a, id) => actions.push(id),
      activities: [activity({ id: "voice:session", kind: "voice", source: "voice", title: "Maria is replying", transcript: "What is on today?", reply: "You have a supplier call at 3.", actions: [{ id: "stop", label: "Stop", primary: true }] })],
    }));
    assert.match(document.body.textContent, /What is on today\?/);
    assert.match(document.body.textContent, /supplier call at 3/);
    await act(async () => { buttonByText(document, /^Stop$/)!.click(); });
    assert.deepEqual(actions, ["stop"]);
  });
});
