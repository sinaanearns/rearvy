import assert from "node:assert/strict";
import test from "node:test";
import { hasReadOnlyScreenIntent } from "./screen-request-intent";
import { prepareMariaScreenRequest } from "@/lib/voice/notch/screen-context-request";
import { findLatestUserMessage } from "./message-normalization";
import type { IncomingMessage } from "./types";

function userMessage(text: string, withImage = true): IncomingMessage {
  return { role: "user", parts: [
    { type: "text", text },
    ...(withImage ? [{ type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,aW1hZ2U=" }] : []),
  ] };
}

test("a real pointer attachment keeps action tools available for mixed action/analysis requests", async () => {
  const payload = await prepareMariaScreenRequest("Merge those and analyze my screen", async () => ({
    ok: true, screenshot: "unused", cursor: { x: 400, y: 100 }, image: { width: 1600, height: 1200 },
    capturedAt: "2026-10-03T10:00:00Z", gesture: { points: [{ x: 100, y: 100 }, { x: 400, y: 100 }] },
  }), {
    assertPermission: async () => undefined,
    markScreenshot: async (_context, name) => new File(["marked-image"], name, { type: "image/jpeg" }),
  });
  assert.ok(payload.messageText.length > 400, "Exercise the full annotation, not just its short command");
  assert.equal(hasReadOnlyScreenIntent(userMessage(payload.messageText), true), false);
  assert.equal(hasReadOnlyScreenIntent(userMessage(payload.messageText), false), true);
  assert.equal(hasReadOnlyScreenIntent(userMessage(payload.messageText, false), true), true);
});

test("an approved pointer action keeps its originating image through the assistant continuation", () => {
  const request = userMessage("Move this and analyze my screen");
  const approval: IncomingMessage = { role: "assistant", parts: [{
    type: "tool-runDesktopWorkflow", toolCallId: "pointed-action", state: "approval-responded",
    input: { task: "Move this" }, approval: { id: "approval-1", approved: true },
  }] };
  const messages = [request, approval];
  assert.equal(hasReadOnlyScreenIntent(findLatestUserMessage(messages), true), false);

  // An older image cannot authorize screen context for a later unillustrated request.
  messages.push(userMessage("Move this and analyze my screen", false));
  assert.equal(hasReadOnlyScreenIntent(findLatestUserMessage(messages), true), true);
});

test("ordinary screen questions retain the existing read-only routing", () => {
  for (const request of ["analyze my screen", "describe the current window", "what do you see on my screen?"]) {
    assert.equal(hasReadOnlyScreenIntent(userMessage(request), true), true, request);
    assert.equal(hasReadOnlyScreenIntent(userMessage(request), false), true, request);
  }
  assert.equal(hasReadOnlyScreenIntent(userMessage("what's the weather today?"), true), false);
  assert.equal(hasReadOnlyScreenIntent(null, true), false);
});
