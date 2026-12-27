/**
 * The last screen of each owner's cloud desktop, kept so the Agent computer
 * panel can show what the worker is doing. Held in this server process only:
 * it is a live preview, not a record (the audit log is the record), and an
 * owner's frame is never readable by anyone else because it is keyed by uid.
 */

export type DesktopFrame = {
  /** JPEG, base64. */
  image: string;
  width: number;
  height: number;
  /** Milliseconds since the epoch; also the cache key the panel sends back. */
  at: number;
};

/** A frame older than this is no longer "live" and is not shown. */
export const DESKTOP_FRAME_TTL_MS = 10 * 60_000;
const MAX_OWNERS = 200;

const globalStore = globalThis as typeof globalThis & { __rearvyDesktopFrames?: Map<string, DesktopFrame> };
const frames = (globalStore.__rearvyDesktopFrames ??= new Map<string, DesktopFrame>());

export function saveDesktopFrame(userId: string, frame: DesktopFrame) {
  frames.delete(userId);
  frames.set(userId, frame);
  // Oldest owners go first, so memory stays bounded.
  while (frames.size > MAX_OWNERS) {
    const oldest = frames.keys().next().value;
    if (oldest === undefined) break;
    frames.delete(oldest);
  }
}

export function readDesktopFrame(userId: string, now = Date.now()): DesktopFrame | null {
  const frame = frames.get(userId);
  if (!frame) return null;
  if (now - frame.at > DESKTOP_FRAME_TTL_MS) {
    frames.delete(userId);
    return null;
  }
  return frame;
}

/** Downscales the step's PNG to a small JPEG. Never throws: a missing preview must not fail the step. */
export async function rememberDesktopScreenshot(
  userId: string,
  png: { base64: string; width: number; height: number },
  now = Date.now()
) {
  try {
    const { default: sharp } = await import("sharp");
    const jpeg = await sharp(Buffer.from(png.base64, "base64"))
      .resize({ width: 1024, withoutEnlargement: true })
      .jpeg({ quality: 70 })
      .toBuffer();
    saveDesktopFrame(userId, { image: jpeg.toString("base64"), width: png.width, height: png.height, at: now });
  } catch {
    // Preview only.
  }
}
