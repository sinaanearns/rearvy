/**
 * "Point anywhere on your screen". The desktop app captures the display under
 * the cursor and reports where the cursor is in that picture. This module marks
 * that spot on the picture and describes it in words, so the model can tell what
 * "this person" or "here" refers to.
 */

export type DesktopPointerContext =
  | {
      ok: true;
      /** data:image/jpeg;base64,... of the display the cursor is on. */
      screenshot: string;
      /** The cursor in image pixels. */
      cursor: { x: number; y: number };
      image: { width: number; height: number };
      capturedAt: string;
      /** A deliberate Ctrl+Alt cursor path, mapped to image pixels. */
      gesture?: { points: Array<{ x: number; y: number }> };
    }
  | { ok: false; reason?: string };

export type DockRegion = { x: number; y: number; width: number; height: number };

export type RingGeometry = { x: number; y: number; radius: number; lineWidth: number };

/**
 * Where to draw the marker. It scales with the picture so it is visible on a
 * 4K screenshot and not oversized on a small one, and its centre is kept inside
 * the picture.
 */
export function getRingGeometry(
  image: { width: number; height: number },
  cursor: { x: number; y: number }
): RingGeometry {
  const shortEdge = Math.min(image.width, image.height);
  const radius = Math.max(18, Math.round(shortEdge * 0.035));
  return {
    x: Math.min(image.width - 1, Math.max(0, cursor.x)),
    y: Math.min(image.height - 1, Math.max(0, cursor.y)),
    radius,
    lineWidth: Math.max(3, Math.round(radius / 7)),
  };
}

/** A short, factual description of the marked spot for the model. */
export function describePointer(
  image: { width: number; height: number },
  cursor: { x: number; y: number }
): string {
  const horizontal = cursor.x < image.width / 3 ? "left" : cursor.x > (image.width * 2) / 3 ? "right" : "centre";
  const vertical = cursor.y < image.height / 3 ? "top" : cursor.y > (image.height * 2) / 3 ? "bottom" : "middle";
  return (
    `[Screen context: the attached screenshot shows the user's screen. The blue ring marks where their cursor is ` +
    `(${horizontal} ${vertical}, at x=${Math.round(cursor.x)}, y=${Math.round(cursor.y)} of ${image.width}x${image.height}). ` +
    `When they say "this", "that" or "here", they mean the item under the ring.]`
  );
}

/** A circle identifies its region; an arrow also records its source and destination. */
export function describePointerContext(context: Extract<DesktopPointerContext, { ok: true }>): string {
  const points = context.gesture?.points.filter(point =>
    Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= 0 && point.x < context.image.width &&
    point.y >= 0 && point.y < context.image.height
  ).slice(0, 256);
  if (!points || points.length < 2) return describePointer(context.image, context.cursor);

  const xs = points.map(point => Math.min(context.image.width - 1, Math.round(point.x)));
  const ys = points.map(point => Math.min(context.image.height - 1, Math.round(point.y)));
  const start = `x=${xs[0]}, y=${ys[0]}`;
  const end = `x=${xs.at(-1)}, y=${ys.at(-1)}`;
  return `[Screen context: the attached ${context.image.width}x${context.image.height} screenshot shows the user's screen. ` +
    `The deliberate blue trail spans x=${Math.min(...xs)}, y=${Math.min(...ys)} to x=${Math.max(...xs)}, y=${Math.max(...ys)}; ` +
    `it starts at ${start} and ends at ${end}. ` +
    `For a circle, "this", "that", "these" or "those" refers to the item(s) inside the circled region. ` +
    `For an arrow, its start and end indicate the source and destination. The blue ring marks the trail endpoint, not the centre of a circle.]`;
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The screenshot could not be read."));
    image.src = source;
  });
}

/** Draws the ring on the screenshot and returns it as a JPEG file. Browser only. */
export async function markPointerOnScreenshot(
  context: Extract<DesktopPointerContext, { ok: true }>,
  fileName: string
): Promise<File> {
  const image = await loadImage(context.screenshot);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || context.image.width;
  canvas.height = image.naturalHeight || context.image.height;
  const drawing = canvas.getContext("2d");
  if (!drawing) throw new Error("The screenshot could not be marked.");

  drawing.drawImage(image, 0, 0, canvas.width, canvas.height);
  const ring = getRingGeometry(canvas, context.cursor);

  if (context.gesture?.points.length) {
    drawing.strokeStyle = "#3b82f6";
    drawing.lineWidth = ring.lineWidth;
    drawing.lineCap = "round";
    drawing.lineJoin = "round";
    drawing.shadowColor = "rgba(59, 130, 246, 0.9)";
    drawing.shadowBlur = 8;
    drawing.beginPath();
    context.gesture.points.forEach((point, index) => {
      if (index === 0) drawing.moveTo(point.x, point.y);
      else drawing.lineTo(point.x, point.y);
    });
    drawing.stroke();
  }

  // A dark halo under a bright ring stays visible on light and dark pages.
  drawing.lineCap = "round";
  drawing.strokeStyle = "rgba(0, 0, 0, 0.55)";
  drawing.lineWidth = ring.lineWidth + 3;
  drawing.beginPath();
  drawing.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
  drawing.stroke();

  drawing.strokeStyle = "#3b82f6";
  drawing.lineWidth = ring.lineWidth;
  drawing.shadowColor = "rgba(59, 130, 246, 0.9)";
  drawing.shadowBlur = ring.radius / 2;
  drawing.beginPath();
  drawing.arc(ring.x, ring.y, ring.radius, 0, Math.PI * 2);
  drawing.stroke();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
  if (!blob) throw new Error("The screenshot could not be marked.");
  return new File([blob], fileName, { type: "image/jpeg" });
}

/** The screenshot unmarked, for an explicit "read my screen" request. */
export function screenshotToFile(
  context: Extract<DesktopPointerContext, { ok: true }>,
  fileName: string
): File | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i.exec(context.screenshot);
  if (!match) return null;
  try {
    const binary = atob(match[2]);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new File([bytes], fileName, { type: match[1].toLowerCase() });
  } catch {
    return null;
  }
}
