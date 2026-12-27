/**
 * Pointing and drawing protocol for Maria's screen answers (modelled on
 * Clicky's `[POINT:x,y:label]`). The model names screen positions in the pixels
 * of the screenshot it was given; this module turns those tags into
 * resolution-free fractions the desktop app can place on any display, and
 * removes the tags so they are never spoken or shown.
 *
 * A `[POINT]` starts a step. A trailing `:click` marks a step the user must do
 * themselves; the pointer then waits for their real click. When teaching, the
 * shape tags `[BOX]`, `[ARROW]`, `[CIRCLE]` and `[NOTE]` attach to the current
 * step and are drawn over the desktop, so a lesson can highlight regions and
 * build a small diagram.
 */

export type GuideColor = "red" | "blue" | "green" | "yellow" | "pink" | "orange" | "purple";
export const GUIDE_COLORS: readonly GuideColor[] = ["red", "blue", "green", "yellow", "pink", "orange", "purple"];

export type GuideShape = (
  | { kind: "box"; x: number; y: number; w: number; h: number; label: string }
  | { kind: "arrow"; x1: number; y1: number; x2: number; y2: number; label: string }
  | { kind: "circle"; x: number; y: number; r: number; label: string }
  | { kind: "note"; x: number; y: number; label: string }
  /** A labelled box with optional second line; drawn by diagrams (never parsed from tags). */
  /** A silhouette or illustration: an SVG path in a 0..100 box, fitted into the x/y/w/h area. */
  | { kind: "art"; x: number; y: number; w: number; h: number; d: string; label: string; tone?: "red" | "blue" | "green" | "amber" | "purple" | "neutral" }
  | { kind: "node"; x: number; y: number; w: number; h: number; label: string; detail?: string; shape?: "box" | "ellipse" | "pill" | "diamond" | "hexagon" | "cylinder" | "cloud" | "document"; tone?: "red" | "blue" | "green" | "amber" | "purple" | "neutral" }
  /** A translucent marker over text or a region, with no outline (like a highlighter). */
  | { kind: "highlight"; x: number; y: number; w: number; h: number; label: string }
  | { kind: "underline"; x1: number; y1: number; x2: number; y2: number; label: string }
  /** A closed outline through three or more points, for shapes that are not rectangles (a triangle, a region). */
  | { kind: "poly"; points: Array<[number, number]>; label: string }
  /** A smooth ink line through the points, ending in an arrowhead: traces a bond, a path, a flow or an outline. */
  | { kind: "path"; points: Array<[number, number]>; label: string }
  /** A curved arrow from (x1,y1) to (x2,y2) bending towards the control point (cx,cy). */
  | { kind: "curve"; x1: number; y1: number; cx: number; cy: number; x2: number; y2: number; label: string }
) & { color?: GuideColor };

export type PointTarget = {
  /** 0..1 across the captured display, left to right. */
  x: number;
  /** 0..1 down the captured display, top to bottom. */
  y: number;
  /** Short caption shown beside the pointer. */
  label: string;
  /** True when the pointer should wait for the user to click this spot. */
  waitForClick?: boolean;
  /** Drawn over the desktop while this step is current. Coordinates are 0..1 fractions. */
  shapes?: GuideShape[];
};

export type ImageSize = { width: number; height: number };

export const MAX_POINT_TARGETS = 6;
/** A lesson may be longer than a quick "where is it?" answer. */
export const MAX_TEACH_TARGETS = 8;
export const MAX_SHAPES_PER_STEP = 8;
export const MAX_SHAPES_TOTAL = 24;
const MAX_LABEL_CHARS = 60;
const MAX_NOTE_CHARS = 90;
const MAX_IMAGE_EDGE = 8000;

const ANY_TAG = /\[(POINT|BOX|ARROW|CIRCLE|NOTE|HIGHLIGHT|UNDERLINE|POLY|CURVE|PATH):([^\]\n]{0,400})\]/gi;
const NO_POINT_TAG = /\[POINT:\s*none\s*\]/gi;
// Anything that still looks like one of our tags after parsing (malformed, truncated).
const LEFTOVER_TAG = /\[(?:POINT|BOX|ARROW|CIRCLE|NOTE|HIGHLIGHT|UNDERLINE|POLY|CURVE|PATH):[^\]\n]*\]?/gi;
const CLICK_SUFFIX = /(?:^|:)\s*click\s*$/i;

function clean(raw: string | undefined, max: number): string {
  const label = (raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return label.length > max ? `${label.slice(0, max - 1).trimEnd()}…` : label;
}

export function isUsableImageSize(size: ImageSize | null | undefined): size is ImageSize {
  return Boolean(
    size &&
      Number.isInteger(size.width) && Number.isInteger(size.height) &&
      size.width > 0 && size.height > 0 &&
      size.width <= MAX_IMAGE_EDGE && size.height <= MAX_IMAGE_EDGE,
  );
}

const SHAPE_PROTOCOL = [
  "While teaching, you may also draw on the screen. These tags attach to the step started by the most recent [POINT]:",
  "[BOX:x,y,w,h:label] outlines a region (x,y is its top-left corner, w and h its size);",
  "[ARROW:x1,y1,x2,y2:label] draws an arrow from the first point to the second;",
  "[CIRCLE:x,y,r:label] rings something (r is the radius);",
  "[NOTE:x,y:short text] places a small text card with its top-left corner at x,y, in empty space;",
  "[HIGHLIGHT:x,y,w,h:label] marks text or a region like a highlighter;",
  "[UNDERLINE:x1,y1,x2,y2:label] underlines something;",
  "[POLY:x1,y1,x2,y2,x3,y3,...:label] outlines any shape through three to eight corner points (a triangle, an irregular region);",
  "[CURVE:x1,y1,cx,cy,x2,y2:label] draws a curved arrow from x1,y1 to x2,y2 bending towards cx,cy;",
  "[PATH:x1,y1,x2,y2,x3,y3,...:label] draws a smooth ink line through two to twelve points, ending in an arrowhead, so you can trace along a real shape: follow the bonds of a molecule, the edge of a diagram, the route a signal or electrons take, the order of a sequence.",
  "When the screen shows a diagram, trace its actual parts with [PATH] (points placed on the lines you can see), add a short [NOTE] or label on each traced part, and draw each trace right after the sentence that explains it, so the drawing appears as you speak.",
  "Any shape may end with a colour after the label, for example [BOX:x,y,w,h:Kick row:red]; colours are red, blue, green, yellow, pink, orange, purple.",
  "Use one colour for what to look at, another for what the user should do, and highlight in yellow.",
  "Every coordinate is in screenshot pixels. Use shapes to point out the parts being taught and, when a concept is not on screen,",
  "to sketch a small labelled diagram of boxes joined by arrows in an empty area. Keep every label under eight words.",
].join(" ");

/** The instruction appended to the screen prompt so the model can point. */
export function describePointingProtocol(size: ImageSize, mode: "answer" | "teach" = "answer"): string {
  const steps = mode === "teach" ? MAX_TEACH_TARGETS : MAX_POINT_TARGETS;
  return [
    `The screenshot is ${size.width} by ${size.height} pixels; (0,0) is its top-left corner.`,
    "When the answer involves a specific button, menu, field, icon or piece of text you can see, point at it by adding",
    "[POINT:x,y:short label] after the sentence that mentions it, where x,y is the centre of that element in screenshot pixels",
    `and the label is two to five words. For a how-to, give the steps in order, one [POINT] per step (at most ${steps}).`,
    "When the user has to click something themselves, add :click after the label, for example [POINT:x,y:Open File menu:click];",
    "the pointer then waits for their click before showing the next step. Use :click only for steps the user must do.",
    ...(mode === "teach" ? [SHAPE_PROTOCOL] : []),
    "Only point at things that are really visible, and never invent coordinates. If nothing should be pointed at, add no tag.",
    "The tags are removed before your words are spoken, so every sentence must still read naturally without them.",
  ].join(" ");
}

export type ParsedPointing = {
  /** The reply with every tag removed, ready to show and speak. */
  text: string;
  targets: PointTarget[];
};

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function parseNumbers(body: string, count: number): { numbers: number[]; rest: string } | null {
  const match = body.match(new RegExp(String.raw`^\s*${Array.from({ length: count }, () => String.raw`(\d{1,5})`).join(String.raw`\s*,\s*`)}\s*(?::(.*))?$`));
  if (!match) return null;
  return { numbers: match.slice(1, 1 + count).map(Number), rest: match[1 + count] ?? "" };
}

const COLOR_SUFFIX = new RegExp(String.raw`:\s*(${GUIDE_COLORS.join("|")})\s*$`, "i");

/** A trailing :colour after the label (or after an empty label). */
function splitColor(body: string): { body: string; color?: GuideColor } {
  const match = body.match(COLOR_SUFFIX);
  if (!match) return { body };
  return { body: body.slice(0, match.index), color: match[1].toLowerCase() as GuideColor };
}

function parseNumberList(body: string, min = 6, max = 16): { numbers: number[]; rest: string } | null {
  const match = body.match(new RegExp(String.raw`^\s*((?:\d{1,5}\s*,\s*){${min - 1},${max - 1}}\d{1,5})\s*(?::(.*))?$`));
  if (!match) return null;
  const numbers = match[1].split(",").map((part) => Number(part.trim()));
  return numbers.length % 2 === 0 ? { numbers, rest: match[2] ?? "" } : null;
}

function parseShape(kind: string, rawBody: string, size: ImageSize): GuideShape | null {
  const { body, color } = splitColor(rawBody);
  const shape = parseShapeBody(kind, body, size);
  // A note needs its text, so "[NOTE:x,y:red]" is a note that says red, not a colour.
  if (!shape && color && kind === "NOTE") return parseShapeBody(kind, rawBody, size);
  return shape && color ? { ...shape, color } : shape;
}

function parseShapeBody(kind: string, body: string, size: ImageSize): GuideShape | null {
  const { width, height } = size;
  switch (kind) {
    case "BOX": {
      const parsed = parseNumbers(body, 4);
      if (!parsed) return null;
      const [x, y, w, h] = parsed.numbers;
      if (w < 4 || h < 4 || x >= width || y >= height) return null;
      return {
        kind: "box",
        x: x / width,
        y: y / height,
        w: clamp01(Math.min(w, width - x) / width),
        h: clamp01(Math.min(h, height - y) / height),
        label: clean(parsed.rest, MAX_LABEL_CHARS),
      };
    }
    case "ARROW": {
      const parsed = parseNumbers(body, 4);
      if (!parsed) return null;
      const [x1, y1, x2, y2] = parsed.numbers;
      if (x1 >= width || x2 >= width || y1 >= height || y2 >= height) return null;
      if (Math.hypot(x2 - x1, y2 - y1) < 8) return null;
      return { kind: "arrow", x1: x1 / width, y1: y1 / height, x2: x2 / width, y2: y2 / height, label: clean(parsed.rest, MAX_LABEL_CHARS) };
    }
    case "CIRCLE": {
      const parsed = parseNumbers(body, 3);
      if (!parsed) return null;
      const [x, y, r] = parsed.numbers;
      if (r < 4 || x >= width || y >= height) return null;
      return { kind: "circle", x: x / width, y: y / height, r: clamp01(r / width), label: clean(parsed.rest, MAX_LABEL_CHARS) };
    }
    case "HIGHLIGHT": {
      const parsed = parseNumbers(body, 4);
      if (!parsed) return null;
      const [x, y, w, h] = parsed.numbers;
      if (w < 4 || h < 4 || x >= width || y >= height) return null;
      return {
        kind: "highlight",
        x: x / width,
        y: y / height,
        w: clamp01(Math.min(w, width - x) / width),
        h: clamp01(Math.min(h, height - y) / height),
        label: clean(parsed.rest, MAX_LABEL_CHARS),
      };
    }
    case "UNDERLINE": {
      const parsed = parseNumbers(body, 4);
      if (!parsed) return null;
      const [x1, y1, x2, y2] = parsed.numbers;
      if (x1 >= width || x2 >= width || y1 >= height || y2 >= height) return null;
      if (Math.hypot(x2 - x1, y2 - y1) < 8) return null;
      return { kind: "underline", x1: x1 / width, y1: y1 / height, x2: x2 / width, y2: y2 / height, label: clean(parsed.rest, MAX_LABEL_CHARS) };
    }
    case "POLY": {
      const parsed = parseNumberList(body);
      if (!parsed) return null;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < parsed.numbers.length; i += 2) {
        const x = parsed.numbers[i];
        const y = parsed.numbers[i + 1];
        if (x >= width || y >= height) return null;
        points.push([x / width, y / height]);
      }
      return points.length >= 3 && points.length <= 8 ? { kind: "poly", points, label: clean(parsed.rest, MAX_LABEL_CHARS) } : null;
    }
    case "PATH": {
      const parsed = parseNumberList(body, 4, 24);
      if (!parsed) return null;
      const points: Array<[number, number]> = [];
      for (let i = 0; i < parsed.numbers.length; i += 2) {
        const x = parsed.numbers[i];
        const y = parsed.numbers[i + 1];
        if (x >= width || y >= height) return null;
        points.push([x / width, y / height]);
      }
      const [first, last] = [points[0], points[points.length - 1]];
      if (Math.hypot((last[0] - first[0]) * width, (last[1] - first[1]) * height) < 8) return null;
      return { kind: "path", points, label: clean(parsed.rest, MAX_LABEL_CHARS) };
    }
    case "CURVE": {
      const parsed = parseNumbers(body, 6);
      if (!parsed) return null;
      const [x1, y1, cx, cy, x2, y2] = parsed.numbers;
      if ([x1, cx, x2].some((v) => v >= width) || [y1, cy, y2].some((v) => v >= height)) return null;
      if (Math.hypot(x2 - x1, y2 - y1) < 8) return null;
      return { kind: "curve", x1: x1 / width, y1: y1 / height, cx: cx / width, cy: cy / height, x2: x2 / width, y2: y2 / height, label: clean(parsed.rest, MAX_LABEL_CHARS) };
    }
    case "NOTE": {
      const parsed = parseNumbers(body, 2);
      if (!parsed) return null;
      const [x, y] = parsed.numbers;
      const label = clean(parsed.rest, MAX_NOTE_CHARS);
      if (!label || x >= width || y >= height) return null;
      return { kind: "note", x: x / width, y: y / height, label };
    }
    default:
      return null;
  }
}

/** Where the pointer should rest for a step that has shapes but no [POINT] of its own. */
function anchorOf(shape: GuideShape): { x: number; y: number } {
  switch (shape.kind) {
    case "art":
    case "node":
    case "highlight":
    case "box":
      return { x: clamp01(shape.x + shape.w / 2), y: clamp01(shape.y + shape.h / 2) };
    case "underline":
      return { x: shape.x2, y: shape.y2 };
    case "curve":
      return { x: shape.x2, y: shape.y2 };
    case "path":
      return { x: shape.points[shape.points.length - 1][0], y: shape.points[shape.points.length - 1][1] };
    case "poly":
      return {
        x: clamp01(shape.points.reduce((sum, point) => sum + point[0], 0) / shape.points.length),
        y: clamp01(shape.points.reduce((sum, point) => sum + point[1], 0) / shape.points.length),
      };
    case "arrow":
      return { x: shape.x2, y: shape.y2 };
    case "circle":
      return { x: shape.x, y: shape.y };
    case "note":
      return { x: shape.x, y: shape.y };
  }
}

/**
 * Extracts pointing and drawing tags. Positions outside the screenshot, tags
 * past the limits and malformed tags are dropped silently: a wrong tag must
 * never block or alter the spoken answer.
 */
export function parsePointTags(
  reply: string,
  size: ImageSize | null | undefined,
  options: { mode?: "answer" | "teach" } = {},
): ParsedPointing {
  const maxSteps = options.mode === "teach" ? MAX_TEACH_TARGETS : MAX_POINT_TARGETS;
  const targets: PointTarget[] = [];
  if (isUsableImageSize(size)) {
    let totalShapes = 0;
    let current: PointTarget | null = null;
    for (const match of reply.matchAll(ANY_TAG)) {
      const kind = match[1].toUpperCase();
      const body = match[2];
      if (kind === "POINT") {
        if (targets.length >= maxSteps) break;
        const point = body.match(/^\s*(\d{1,5})\s*,\s*(\d{1,5})\s*(?::(.*))?$/);
        if (!point) continue;
        const x = Number(point[1]);
        const y = Number(point[2]);
        if (x >= size.width || y >= size.height) continue;
        let rawLabel = point[3];
        const waitForClick = rawLabel !== undefined && CLICK_SUFFIX.test(rawLabel);
        if (waitForClick) rawLabel = rawLabel!.replace(CLICK_SUFFIX, "");
        current = {
          x: (x + 0.5) / size.width,
          y: (y + 0.5) / size.height,
          label: clean(rawLabel, MAX_LABEL_CHARS),
          ...(waitForClick ? { waitForClick: true } : {}),
        };
        targets.push(current);
        continue;
      }
      if (totalShapes >= MAX_SHAPES_TOTAL) continue;
      const shape = parseShape(kind, body, size);
      if (!shape) continue;
      if (!current) {
        // Drawing before any [POINT]: the shape's own anchor becomes the first step.
        if (targets.length >= maxSteps) break;
        current = { ...anchorOf(shape), label: "" };
        targets.push(current);
      }
      if ((current.shapes?.length ?? 0) >= MAX_SHAPES_PER_STEP) continue;
      current.shapes = [...(current.shapes ?? []), shape];
      totalShapes += 1;
    }
  }
  const text = reply
    .replace(ANY_TAG, " ")
    .replace(NO_POINT_TAG, " ")
    .replace(LEFTOVER_TAG, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([.,!?;:])/g, "$1")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
  return { text, targets };
}
