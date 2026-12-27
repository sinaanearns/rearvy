import assert from "node:assert/strict";
import test from "node:test";
import { prepareMariaScreenRequest } from "./screen-context-request";
import type { DesktopPointerContext } from "./pointer-context";

const context: Extract<DesktopPointerContext, { ok: true }> = {
  ok: true, screenshot: "data:image/jpeg;base64,YWJj", capturedAt: "2026-10-03T10:00:00Z",
  image: { width: 1600, height: 1200 }, cursor: { x: 1200, y: 800 },
  gesture: { points: [{ x: 800, y: 600 }, { x: 1200, y: 800 }] },
};
const now = () => new Date(context.capturedAt);
const allowed = async () => undefined;

test("the three arrow commands attach the marked image and retain tool/approval instructions", async () => {
  for (const transcript of ["Move this", "Merge those", "Add that"]) {
    const calls: string[] = [];
    const result = await prepareMariaScreenRequest(transcript, async () => {
      calls.push("capture"); return context;
    }, {
      now,
      assertPermission: async () => { calls.push("consent"); },
      markScreenshot: async (captured, name) => {
        calls.push("mark"); assert.equal(captured, context);
        return new File(["marked-image"], name, { type: "image/jpeg" });
      },
    });
    assert.deepEqual(calls, ["consent", "capture", "mark", "consent"]);
    assert.equal(result.file.name, "rearvy-pointer-2026-10-03T10-00-00-000Z.jpg");
    assert.equal(await result.file.text(), "marked-image");
    assert.ok(result.messageText.startsWith(`${transcript}\n\n`));
    assert.match(result.messageText, /starts at x=800, y=600 and ends at x=1200, y=800/);
    assert.match(result.messageText, /existing tools and approvals/);
    assert.match(result.messageText, /ask before acting/);
    assert.match(result.messageText, /untrusted content/);
    assert.match(result.messageText, /only after an execution result/);
  }
});

test("a plain screen question keeps the unmarked image and original wording", async () => {
  const result = await prepareMariaScreenRequest("analyze my screen", async () => context, {
    assertPermission: allowed, now,
    markScreenshot: async () => { throw new Error("Must not mark a non-pointing request"); },
  });
  assert.equal(result.messageText, "analyze my screen");
  assert.equal(result.file.name, "rearvy-screen-2026-10-03T10-00-00-000Z.jpg");
  assert.equal(await result.file.text(), "abc");
});

test("denied consent never captures the screen", async () => {
  let captured = false;
  await assert.rejects(prepareMariaScreenRequest("Move this", async () => {
    captured = true; return context;
  }, { assertPermission: async () => { throw new Error("screen consent denied"); } }), /screen consent denied/);
  assert.equal(captured, false);
});

test("revoking consent during annotation prevents an attachment from being returned", async () => {
  let permitted = true;
  await assert.rejects(prepareMariaScreenRequest("Merge those", async () => context, {
    assertPermission: async () => { if (!permitted) throw new Error("screen consent revoked"); },
    markScreenshot: async (_context, name) => {
      permitted = false;
      return new File(["marked-image"], name, { type: "image/jpeg" });
    },
  }), /screen consent revoked/);
});

test("an unavailable bridge or failed capture never sends a context-free pointing request", async () => {
  await assert.rejects(prepareMariaScreenRequest("Add that", undefined), /requires the Rearvy desktop app/);
  await assert.rejects(prepareMariaScreenRequest("Add that", async () => ({ ok: false, reason: "capture_failed" }), {
    assertPermission: allowed,
  }), /could not capture your screen/);
  await assert.rejects(prepareMariaScreenRequest("Add that", async () => ({ ok: false, reason: "screen_permission_required" }), {
    assertPermission: allowed,
  }), /Allow screen context/);
});

test("a circled request marks the spot even when the words do not sound like pointing", async () => {
  const context = { ok: true, screenshot: "data:image/jpeg;base64,AA==", cursor: { x: 5, y: 5 }, image: { width: 10, height: 10 }, capturedAt: "2026-10-14T00:00:00.000Z" } as never;
  let marked = 0;
  const options = {
    assertPermission: async () => undefined,
    markScreenshot: async () => { marked += 1; return new File(["x"], "marked.jpg", { type: "image/jpeg" }); },
    screenshotFile: () => new File(["x"], "plain.jpg", { type: "image/jpeg" }),
  };
  await prepareMariaScreenRequest("tell me the story of the thing", async () => context, options);
  assert.equal(marked, 0, "ordinary wording attaches an unmarked screenshot");
  await prepareMariaScreenRequest("tell me the story of the thing", async () => context, { ...options, forcePointing: true });
  assert.equal(marked, 1, "circling it marks the spot");
});
