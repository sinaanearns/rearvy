import assert from "node:assert/strict";
import test from "node:test";
import { act, createElement } from "react";
import type { HTMLElement as TestElement } from "happy-dom";

import { fireEvent, withDom } from "@/app/dictation-overlay/notch/notch-test-support";

type TestDocument = Parameters<Parameters<typeof withDom>[0]>[0]["document"];
import { DEFAULT_WORK_OPTIONS, SlaveComposer } from "./slave-composer";

const noop = () => {};
function composer(props: Partial<Parameters<typeof SlaveComposer>[0]> = {}) {
  return createElement(SlaveComposer, {
    name: "Aro", draft: "", onDraftChange: noop, options: DEFAULT_WORK_OPTIONS, onOptionsChange: noop,
    busy: false, queued: [], onRemoveQueued: noop, onStop: noop, attachments: [], uploading: false,
    onAttach: noop, onRemoveAttachment: noop, error: null, onSubmit: noop, ...props,
  });
}
const byLabel = (document: TestDocument, label: string) => document.querySelector(`[aria-label="${label}"]`) as unknown as TestElement | null;

test("idle: Send, no Stop, nothing queued", async () => {
  await withDom(async ({ document, render }) => {
    await render(composer({ draft: "hello" }));
    assert.ok(byLabel(document, "Send"));
    assert.equal(byLabel(document, "Stop"), null);
    assert.equal(document.querySelector("[aria-label='Queued messages']"), null);
    assert.equal((document.querySelector("textarea") as unknown as { disabled: boolean }).disabled, false);
  });
});

test("while a reply is being written the box stays usable, Stop appears and Send becomes Queue", async () => {
  await withDom(async ({ document, window, render }) => {
    let stopped = 0;
    let submitted = 0;
    await render(composer({ busy: true, draft: "and also the pricing page", onStop: () => { stopped += 1; }, onSubmit: () => { submitted += 1; } }));
    const box = document.querySelector("textarea") as unknown as TestElement & { disabled: boolean };
    assert.equal(box.disabled, false, "typing ahead is allowed");
    const send = byLabel(document, "Add to queue")!;
    assert.ok(send, "Send is now Queue");
    assert.equal((send as unknown as { disabled: boolean }).disabled, false);
    assert.match(send.textContent ?? "", /Queue/);
    await act(async () => { send.click(); });
    assert.equal(submitted, 1);
    await act(async () => { byLabel(document, "Stop")!.click(); });
    assert.equal(stopped, 1);
    await act(async () => { fireEvent(window, box, "KeyboardEvent", "keydown", { key: "Escape" }); });
    assert.equal(stopped, 2, "Escape stops the reply too");
  });
});

test("Escape does nothing when no reply is being written", async () => {
  await withDom(async ({ document, window, render }) => {
    let stopped = 0;
    await render(composer({ onStop: () => { stopped += 1; } }));
    await act(async () => { fireEvent(window, document.querySelector("textarea") as unknown as TestElement, "KeyboardEvent", "keydown", { key: "Escape" }); });
    assert.equal(stopped, 0);
  });
});

test("queued messages are listed in order, the first is Next, and each can be removed", async () => {
  await withDom(async ({ document, render }) => {
    const removed: string[] = [];
    await render(composer({
      busy: true,
      queued: [{ id: "q1", label: "find me clients for rearvy" }, { id: "q2", label: "2 attached files" }],
      onRemoveQueued: (id) => removed.push(id),
    }));
    const rows = Array.from(document.querySelectorAll("[aria-label='Queued messages'] li"));
    assert.equal(rows.length, 2);
    assert.match(rows[0].textContent ?? "", /Next.*find me clients for rearvy/);
    assert.match(rows[1].textContent ?? "", /Queued.*2 attached files/);
    await act(async () => { (document.querySelector("[aria-label='Remove queued message: 2 attached files']") as unknown as TestElement).click(); });
    assert.deepEqual(removed, ["q2"]);
  });
});

test("sending is still blocked while a file uploads or there is nothing to send", async () => {
  await withDom(async ({ document, render }) => {
    await render(composer({ busy: true, draft: "" }));
    assert.equal((byLabel(document, "Add to queue") as unknown as { disabled: boolean }).disabled, true);
  });
  await withDom(async ({ document, render }) => {
    await render(composer({ draft: "hi", uploading: true }));
    assert.equal((byLabel(document, "Send") as unknown as { disabled: boolean }).disabled, true);
  });
});
