"use strict";

// The dock window is a transparent canvas the notch draws on. It is larger than
// the collapsed handle so Maria's panel (a draft, a calendar event, a file list)
// has room to grow downward from the top edge. Only the part the renderer reports
// as visible receives mouse input; everything else passes clicks to the apps below.
const DICTATION_DOCK_WIDTH = 520;
const DICTATION_DOCK_HEIGHT = 600;
const DICTATION_DOCK_VISIBLE_WIDTH = 500;

const COLLAPSED_HANDLE_SIZE = Object.freeze({ width: 236, height: 24 });
const TOOLBAR_SIZE = Object.freeze({ width: 454, height: 128 });
const MAX_DICTATION_REGIONS = 16;

function centeredRegion(size) {
  return Object.freeze({
    x: Math.round((DICTATION_DOCK_WIDTH - size.width) / 2),
    y: 0,
    width: size.width,
    height: size.height,
  });
}

// These rectangles follow the collapsed notch and the expanded toolbar in
// website/src/app/dictation-overlay/dictation-dock.tsx. The collapsed target is
// tall enough to remain easy to click at the screen edge.
const COLLAPSED_HANDLE_REGION = centeredRegion(COLLAPSED_HANDLE_SIZE);
const EXPANDED_CONTENT_REGION = centeredRegion(TOOLBAR_SIZE);

/**
 * Validates a rectangle sent by the renderer and clamps it to the window. The
 * renderer is a web page, so its numbers are untrusted: anything not finite,
 * or with no area left after clamping, is rejected rather than guessed at.
 */
function normalizeDictationRegion(region) {
  if (!region || typeof region !== "object") return null;
  const { x, y, width, height } = region;
  if (![x, y, width, height].every((value) => typeof value === "number" && Number.isFinite(value))) {
    return null;
  }
  const left = Math.max(0, Math.floor(x));
  const top = Math.max(0, Math.floor(y));
  const right = Math.min(DICTATION_DOCK_WIDTH, Math.ceil(x + width));
  const bottom = Math.min(DICTATION_DOCK_HEIGHT, Math.ceil(y + height));
  if (right - left < 1 || bottom - top < 1) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Accept the original single rectangle or a bounded list of visible surfaces. */
function normalizeDictationRegions(region) {
  const input = Array.isArray(region) ? region : [region];
  if (input.length === 0 || input.length > MAX_DICTATION_REGIONS) return null;
  const regions = input.map(normalizeDictationRegion);
  return regions.every(Boolean) ? regions : null;
}

// With a measured region the expanded shape hugs what is on screen. Without one
// (the renderer has not reported yet) it falls back to the toolbar's footprint.
function getDictationWindowShape(expanded, region = null) {
  if (typeof expanded !== "boolean") {
    throw new TypeError("Dictation dock expanded state must be a boolean.");
  }

  return normalizeDictationRegions(region) ?? [
    { ...(expanded ? EXPANDED_CONTENT_REGION : COLLAPSED_HANDLE_REGION) },
  ];
}

function applyDictationWindowMouseMode(
  window,
  { ignoreMouseEvents, expanded, region = null, platform = process.platform }
) {
  if (!window || typeof window.setIgnoreMouseEvents !== "function") {
    throw new TypeError("A dictation BrowserWindow is required.");
  }
  if (typeof ignoreMouseEvents !== "boolean") {
    throw new TypeError("Dictation mouse passthrough state must be a boolean.");
  }

  if (platform !== "darwin" && typeof window.setShape === "function") {
    // The expanded region also contains the status and tooltip bubbles drawn
    // beside the toolbar. Mouse passthrough still lets clicks reach other apps
    // whenever the cursor is outside the toolbar itself.
    window.setShape(getDictationWindowShape(expanded, region));
    window.setIgnoreMouseEvents(expanded && ignoreMouseEvents, { forward: true });
    return { mode: "native-shape" };
  }

  // macOS has no BrowserWindow.setShape support, so keep the forwarded-mouse
  // fallback for platforms where the native hit region is unavailable.
  window.setIgnoreMouseEvents(ignoreMouseEvents, { forward: true });
  return { mode: "mouse-forwarding" };
}

module.exports = {
  DICTATION_DOCK_HEIGHT,
  DICTATION_DOCK_VISIBLE_WIDTH,
  DICTATION_DOCK_WIDTH,
  applyDictationWindowMouseMode,
  getDictationWindowShape,
  normalizeDictationRegion,
  normalizeDictationRegions,
};
