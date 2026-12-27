/**
 * Multi-monitor geometry for desktop automation.
 *
 * Every automation primitive — screenshots, pointer moves, window placement —
 * has to agree on one question: which screen, and where on it. Electron reports
 * displays in a single virtual coordinate space whose origin is the primary
 * display's top-left, so a second monitor to the left has negative x values and
 * naive per-display math silently clicks the wrong screen.
 *
 * These helpers are pure so the mapping can be tested without a display server.
 * The caller passes the display list (from Electron's `screen` module) in.
 */

function toFiniteInteger(value, fallback = 0) {
  const rounded = Math.round(Number(value));
  return Number.isFinite(rounded) ? rounded : fallback;
}

function normalizeBounds(bounds) {
  const source = bounds && typeof bounds === "object" ? bounds : {};
  return {
    x: toFiniteInteger(source.x, 0),
    y: toFiniteInteger(source.y, 0),
    width: Math.max(1, toFiniteInteger(source.width, 1)),
    height: Math.max(1, toFiniteInteger(source.height, 1)),
  };
}

/** Normalizes one Electron display into the shape the rest of this file uses. */
function describeDisplay(display, index = 0) {
  const source = display && typeof display === "object" ? display : {};
  const bounds = normalizeBounds(source.bounds);
  return {
    id: source.id === undefined || source.id === null ? index : source.id,
    index,
    label:
      typeof source.label === "string" && source.label.trim()
        ? source.label.trim().slice(0, 120)
        : `Display ${index + 1}`,
    bounds,
    workArea: source.workArea ? normalizeBounds(source.workArea) : bounds,
    scaleFactor:
      Number.isFinite(Number(source.scaleFactor)) && Number(source.scaleFactor) > 0
        ? Number(source.scaleFactor)
        : 1,
    rotation: toFiniteInteger(source.rotation, 0),
    internal: source.internal === true,
    primary: source.primary === true,
  };
}

/**
 * Normalizes the whole display list and marks exactly one primary. Electron's
 * own display objects do not carry a `primary` flag, so the caller may pass the
 * primary display's id; otherwise the display containing the origin wins.
 */
function describeDisplays(displays, options = {}) {
  const list = (Array.isArray(displays) ? displays : []).map((display, index) =>
    describeDisplay(display, index)
  );
  if (list.length === 0) return [];

  const requestedPrimaryId = options.primaryDisplayId;
  let primaryIndex = list.findIndex(
    (display) => display.id === requestedPrimaryId
  );
  if (primaryIndex < 0) {
    primaryIndex = list.findIndex(
      (display) => display.bounds.x === 0 && display.bounds.y === 0
    );
  }
  if (primaryIndex < 0) primaryIndex = 0;

  return list.map((display, index) => ({
    ...display,
    primary: index === primaryIndex,
  }));
}

function containsPoint(bounds, point) {
  return (
    point.x >= bounds.x &&
    point.x < bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y < bounds.y + bounds.height
  );
}

function centerOf(bounds) {
  return {
    x: bounds.x + Math.floor(bounds.width / 2),
    y: bounds.y + Math.floor(bounds.height / 2),
  };
}

function squaredDistance(a, b) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

/**
 * The display a global point sits on. A point outside every display (a stale
 * coordinate, or the gap between mismatched monitors) resolves to the nearest
 * display rather than failing, because pointer input is clamped there anyway.
 */
function displayForPoint(displays, point) {
  if (displays.length === 0) return null;
  const target = {
    x: toFiniteInteger(point?.x, 0),
    y: toFiniteInteger(point?.y, 0),
  };
  const exact = displays.find((display) => containsPoint(display.bounds, target));
  if (exact) return exact;
  return displays.reduce((closest, display) =>
    squaredDistance(centerOf(display.bounds), target) <
    squaredDistance(centerOf(closest.bounds), target)
      ? display
      : closest
  );
}

/** The display holding most of a window's area. */
function displayForBounds(displays, bounds) {
  if (displays.length === 0) return null;
  const window = normalizeBounds(bounds);
  let best = null;
  let bestOverlap = -1;
  for (const display of displays) {
    const overlapWidth = Math.max(
      0,
      Math.min(window.x + window.width, display.bounds.x + display.bounds.width) -
        Math.max(window.x, display.bounds.x)
    );
    const overlapHeight = Math.max(
      0,
      Math.min(window.y + window.height, display.bounds.y + display.bounds.height) -
        Math.max(window.y, display.bounds.y)
    );
    const overlap = overlapWidth * overlapHeight;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      best = display;
    }
  }
  return bestOverlap > 0 ? best : displayForPoint(displays, centerOf(window));
}

/**
 * Resolves a display selector into one display.
 *
 * Accepts what a person or an agent would actually say or send: a display id, a
 * zero-based index, "primary", "external", "internal", a label substring, a
 * point, or window bounds. An unrecognized selector resolves to the primary
 * display rather than a random one.
 */
function resolveTargetDisplay(displays, selector) {
  const list = Array.isArray(displays) ? displays : [];
  if (list.length === 0) return null;
  const primary = list.find((display) => display.primary) ?? list[0];
  if (selector === undefined || selector === null || selector === "") return primary;

  if (typeof selector === "number" && Number.isFinite(selector)) {
    const byId = list.find((display) => display.id === selector);
    if (byId) return byId;
    const index = Math.trunc(selector);
    return list[index] ?? primary;
  }

  if (typeof selector === "string") {
    const normalized = selector.trim().toLowerCase();
    if (!normalized) return primary;
    if (normalized === "primary" || normalized === "main") return primary;
    if (normalized === "internal" || normalized === "builtin" || normalized === "laptop") {
      return list.find((display) => display.internal) ?? primary;
    }
    if (normalized === "external" || normalized === "secondary") {
      return (
        list.find((display) => !display.primary && !display.internal) ??
        list.find((display) => !display.primary) ??
        primary
      );
    }
    const numeric = Number(normalized);
    if (Number.isFinite(numeric)) {
      return resolveTargetDisplay(list, numeric);
    }
    const byLabel = list.find((display) =>
      display.label.toLowerCase().includes(normalized)
    );
    if (byLabel) return byLabel;
    return primary;
  }

  if (selector && typeof selector === "object") {
    if ("width" in selector && "height" in selector) {
      return displayForBounds(list, selector);
    }
    if ("x" in selector && "y" in selector) {
      return displayForPoint(list, selector);
    }
    if ("displayId" in selector) {
      return resolveTargetDisplay(list, selector.displayId);
    }
  }

  return primary;
}

/**
 * Converts a point expressed relative to one display's top-left into the global
 * coordinate space that pointer and screenshot APIs use.
 */
function displayPointToGlobal(display, point) {
  const bounds = display?.bounds ?? { x: 0, y: 0, width: 1, height: 1 };
  return {
    x: bounds.x + toFiniteInteger(point?.x, 0),
    y: bounds.y + toFiniteInteger(point?.y, 0),
  };
}

/** The inverse of `displayPointToGlobal`. */
function globalPointToDisplay(display, point) {
  const bounds = display?.bounds ?? { x: 0, y: 0, width: 1, height: 1 };
  return {
    x: toFiniteInteger(point?.x, 0) - bounds.x,
    y: toFiniteInteger(point?.y, 0) - bounds.y,
  };
}

/**
 * Clamps a point so it lands on the given display. Automation that computes a
 * coordinate from a stale screenshot must never click a different monitor.
 */
function clampPointToDisplay(display, point) {
  const bounds = display?.bounds ?? { x: 0, y: 0, width: 1, height: 1 };
  return {
    x: Math.min(
      Math.max(toFiniteInteger(point?.x, bounds.x), bounds.x),
      bounds.x + bounds.width - 1
    ),
    y: Math.min(
      Math.max(toFiniteInteger(point?.y, bounds.y), bounds.y),
      bounds.y + bounds.height - 1
    ),
  };
}

/** Fits window bounds inside a display's work area, shrinking only if needed. */
function clampBoundsToDisplay(display, bounds) {
  const area = display?.workArea ?? display?.bounds ?? { x: 0, y: 0, width: 1, height: 1 };
  const window = normalizeBounds(bounds);
  const width = Math.min(window.width, area.width);
  const height = Math.min(window.height, area.height);
  return {
    x: Math.min(Math.max(window.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(window.y, area.y), area.y + area.height - height),
    width,
    height,
  };
}

/**
 * The rectangle a screenshot of one display should capture, in the global space
 * a capture API expects, plus the scale factor needed to map captured pixels
 * back to coordinates.
 */
function captureRegionForDisplay(display) {
  const bounds = display?.bounds ?? { x: 0, y: 0, width: 1, height: 1 };
  const scaleFactor = display?.scaleFactor ?? 1;
  return {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    scaleFactor,
    pixelWidth: Math.round(bounds.width * scaleFactor),
    pixelHeight: Math.round(bounds.height * scaleFactor),
  };
}

/**
 * Maps a pixel coordinate inside a captured image back to a global point,
 * accounting for both the display's origin and its scale factor. Without this,
 * clicking what a model saw on a HiDPI second monitor lands in the wrong place.
 */
function capturedPixelToGlobalPoint(display, pixel, capturedSize) {
  const region = captureRegionForDisplay(display);
  const width = Math.max(1, toFiniteInteger(capturedSize?.width, region.pixelWidth));
  const height = Math.max(1, toFiniteInteger(capturedSize?.height, region.pixelHeight));
  const ratioX = region.width / width;
  const ratioY = region.height / height;
  return clampPointToDisplay(display, {
    x: region.x + Math.round(toFiniteInteger(pixel?.x, 0) * ratioX),
    y: region.y + Math.round(toFiniteInteger(pixel?.y, 0) * ratioY),
  });
}

/** A compact, model-safe description of the display layout. */
function summarizeDisplays(displays) {
  return (Array.isArray(displays) ? displays : []).map((display) => ({
    id: display.id,
    index: display.index,
    label: display.label,
    primary: display.primary === true,
    internal: display.internal === true,
    width: display.bounds.width,
    height: display.bounds.height,
    scaleFactor: display.scaleFactor,
    position: { x: display.bounds.x, y: display.bounds.y },
  }));
}

module.exports = {
  capturedPixelToGlobalPoint,
  captureRegionForDisplay,
  clampBoundsToDisplay,
  clampPointToDisplay,
  describeDisplay,
  describeDisplays,
  displayForBounds,
  displayForPoint,
  displayPointToGlobal,
  globalPointToDisplay,
  resolveTargetDisplay,
  summarizeDisplays,
};
