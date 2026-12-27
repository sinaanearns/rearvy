import { normalizeScreenshotDataUrl } from "./screenshot-data-url";
import { isScreenReadIntent } from "../screen-intent";

const SCREENSHOT_DATA_URL_PATTERN = /^data:(image\/[a-z0-9.+-]+);base64,([a-z0-9+/=]+)$/i;

export function screenshotDataUrlToFile(dataUrl: unknown, fileName: string): File | null {
  const normalizedDataUrl = normalizeScreenshotDataUrl(dataUrl);
  if (!normalizedDataUrl) return null;

  const match = normalizedDataUrl.match(SCREENSHOT_DATA_URL_PATTERN);
  if (!match) return null;

  try {
    const binary = atob(match[2]);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new File([bytes], fileName, { type: match[1].toLowerCase() });
  } catch {
    return null;
  }
}

export async function captureScreenFileForRequest(
  request: string,
  captureScreen?: () => Promise<string | null>,
  capturedAt = new Date()
): Promise<File | null> {
  if (!isScreenReadIntent(request)) return null;
  if (typeof captureScreen !== "function") {
    throw new Error("Screen reading requires the Rearvy desktop app.");
  }

  const screenshotDataUrl = await captureScreen();
  const screenshotFile = screenshotDataUrlToFile(
    screenshotDataUrl,
    `rearvy-screen-${capturedAt.toISOString().replace(/[:.]/g, "-")}.png`
  );
  if (!screenshotFile) {
    throw new Error("Maria could not capture a readable screenshot. Please try again.");
  }

  return screenshotFile;
}
