import assert from "node:assert/strict";
import test from "node:test";

import {
  DESKTOP_FRAME_TTL_MS,
  readDesktopFrame,
  rememberDesktopScreenshot,
  saveDesktopFrame,
} from "./desktop-frame-store";

test("a frame is private to its owner and expires", () => {
  saveDesktopFrame("owner-a", { image: "abc", width: 10, height: 10, at: 1_000 });
  assert.equal(readDesktopFrame("owner-a", 2_000)?.image, "abc");
  assert.equal(readDesktopFrame("owner-b", 2_000), null);
  assert.equal(readDesktopFrame("owner-a", 1_000 + DESKTOP_FRAME_TTL_MS + 1), null);
});

test("an unreadable screenshot is skipped without throwing", async () => {
  await rememberDesktopScreenshot("owner-c", { base64: "not-an-image", width: 1, height: 1 }, 5_000);
  assert.equal(readDesktopFrame("owner-c", 5_001), null);
});

test("a real PNG becomes a stored JPEG frame", async () => {
  const { default: sharp } = await import("sharp");
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#336699" } }).png().toBuffer();
  await rememberDesktopScreenshot("owner-d", { base64: png.toString("base64"), width: 64, height: 48 }, 9_000);
  const frame = readDesktopFrame("owner-d", 9_001);
  assert.ok(frame && frame.width === 64 && frame.image.length > 0);
});
