import assert from "node:assert/strict";
import test from "node:test";
import { captureScreenFileForRequest, screenshotDataUrlToFile } from "./screenshot-file.ts";

test("converts a safe screenshot data URL into an image attachment", async () => {
  const file = screenshotDataUrlToFile("data:image/png;base64,c2NyZWVu", "screen.png");

  assert.ok(file);
  assert.equal(file.name, "screen.png");
  assert.equal(file.type, "image/png");
  assert.equal(await file.text(), "screen");
});

test("rejects malformed or non-image screenshot data", () => {
  assert.equal(screenshotDataUrlToFile(null, "screen.png"), null);
  assert.equal(screenshotDataUrlToFile("https://example.com/image.png", "screen.png"), null);
  assert.equal(screenshotDataUrlToFile("data:image/svg+xml;base64,PHN2Zz4=", "screen.png"), null);
  assert.equal(screenshotDataUrlToFile("data:image/png;base64,%%%", "screen.png"), null);
});

test("captures a screenshot only for explicit screen-reading requests", async () => {
  let captureCount = 0;
  const captureScreen = async () => {
    captureCount += 1;
    return "data:image/png;base64,c2NyZWVu";
  };

  const ordinaryRequest = await captureScreenFileForRequest("Tell me about my business", captureScreen);
  assert.equal(ordinaryRequest, null);
  assert.equal(captureCount, 0);

  const screenshot = await captureScreenFileForRequest(
    "Take a screenshot and read and analyze it",
    captureScreen,
    new Date("2026-09-25T00:00:00.000Z")
  );
  assert.ok(screenshot);
  assert.equal(screenshot.name, "rearvy-screen-2026-09-25T00-00-00-000Z.png");
  assert.equal(captureCount, 1);
});

test("reports a clear error when a screen request has no desktop capture bridge", async () => {
  await assert.rejects(
    captureScreenFileForRequest("Read my screen"),
    /Screen reading requires the Rearvy desktop app/
  );
});
