"use strict";

const { capturePointerContext, mapCursorToImage } = require("./pointer-context.cjs");

/** A gesture chooses its display before capture, so moving to the notch cannot retarget it. */
async function captureGestureContext({ screen, desktopCapturer, gesture }) {
  if (!gesture?.points?.length) return capturePointerContext({ screen, desktopCapturer });
  const anchor = gesture.points[0];
  const display = screen.getDisplayNearestPoint(anchor);
  const points = gesture.points.filter((entry) => entry.x >= display.bounds.x && entry.y >= display.bounds.y &&
    entry.x < display.bounds.x + display.bounds.width && entry.y < display.bounds.y + display.bounds.height);
  const cursor = points.at(-1) || anchor;
  const context = await capturePointerContext({
    screen: { getCursorScreenPoint: () => cursor, getDisplayNearestPoint: () => display }, desktopCapturer,
  });
  return context ? { ...context, gesture: { points: points.map((entry) => mapCursorToImage(entry, display.bounds, context.image)) } } : null;
}

module.exports = { captureGestureContext };
