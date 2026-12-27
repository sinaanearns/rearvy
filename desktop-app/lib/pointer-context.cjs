"use strict";

// "Point anywhere on your screen": when the user's request leans on what is
// under the cursor ("who is this person?"), Maria captures the display the
// cursor is on and reports where the cursor is inside that picture, so the
// model sees exactly what the user was pointing at.

const MAX_CAPTURE_EDGE = 2560;
const JPEG_QUALITY = 82;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Pixel size for the capture: the display's physical size, scaled down so the
 * longer edge is at most `maxEdge`. Large screenshots cost model tokens without
 * making the pointed-at text any easier to read.
 */
function computeCaptureSize(displaySize, scaleFactor, maxEdge = MAX_CAPTURE_EDGE) {
  const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  const physicalWidth = Math.max(1, Math.round(displaySize.width * scale));
  const physicalHeight = Math.max(1, Math.round(displaySize.height * scale));
  const longest = Math.max(physicalWidth, physicalHeight);
  if (longest <= maxEdge) return { width: physicalWidth, height: physicalHeight };
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(physicalWidth * ratio)),
    height: Math.max(1, Math.round(physicalHeight * ratio)),
  };
}

/** Cursor position (screen DIPs) as a pixel position inside the captured image. */
function mapCursorToImage(cursor, displayBounds, imageSize) {
  const relativeX = (cursor.x - displayBounds.x) / displayBounds.width;
  const relativeY = (cursor.y - displayBounds.y) / displayBounds.height;
  return {
    x: clamp(Math.round(relativeX * imageSize.width), 0, imageSize.width - 1),
    y: clamp(Math.round(relativeY * imageSize.height), 0, imageSize.height - 1),
  };
}

function pickScreenSource(sources, displayId) {
  const screens = (Array.isArray(sources) ? sources : []).filter(
    (source) => typeof source?.id === "string" && source.id.startsWith("screen:")
  );
  return screens.find((source) => String(source.display_id) === String(displayId)) || screens[0] || null;
}

/**
 * Captures the display under the cursor. Returns null when the capture is not
 * available; the caller then answers without a screenshot instead of failing.
 */
async function capturePointerContext({ screen, desktopCapturer, now = Date.now }) {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const size = computeCaptureSize(display.size ?? display.bounds, display.scaleFactor);

  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: size,
    fetchWindowIcons: false,
  });
  const source = pickScreenSource(sources, display.id);
  const thumbnail = source?.thumbnail;
  if (!thumbnail || (typeof thumbnail.isEmpty === "function" && thumbnail.isEmpty())) return null;

  const imageSize = typeof thumbnail.getSize === "function" ? thumbnail.getSize() : size;
  const jpeg = thumbnail.toJPEG(JPEG_QUALITY);
  if (!jpeg || jpeg.length === 0) return null;

  return {
    screenshot: `data:image/jpeg;base64,${jpeg.toString("base64")}`,
    cursor: mapCursorToImage(cursor, display.bounds, imageSize),
    image: { width: imageSize.width, height: imageSize.height },
    capturedAt: new Date(now()).toISOString(),
    // Lets the guiding pointer land on the display that was actually captured.
    displayId: display.id,
  };
}

module.exports = {
  MAX_CAPTURE_EDGE,
  capturePointerContext,
  computeCaptureSize,
  mapCursorToImage,
  pickScreenSource,
};
