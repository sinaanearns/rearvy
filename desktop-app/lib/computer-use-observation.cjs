"use strict";
const { spawn } = require("node:child_process");
const path = require("node:path");
const crypto = require("node:crypto");
const ACCESSIBILITY_TIMEOUT_MS = 20_000;

function readAccessibility(script, signal) {
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-File", script], { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "ignore"] });
    let output = "";
    let timedOut = false;
    const stop = () => child.kill();
    const timer = setTimeout(() => { timedOut = true; stop(); }, ACCESSIBILITY_TIMEOUT_MS);
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    child.stdout.on("data", data => { output += data.toString(); if (output.length > 100_000) stop(); });
    child.on("error", () => { clearTimeout(timer); signal?.removeEventListener("abort", stop); reject(new Error("Windows accessibility is unavailable.")); });
    child.on("exit", code => {
      clearTimeout(timer); signal?.removeEventListener("abort", stop);
      if (timedOut) { reject(new Error("Privacy inspection exceeded 20 seconds. Close complex or unresponsive windows and retry.")); return; }
      if (code !== 0 || signal?.aborted) { reject(new Error("Could not safely inspect the desktop. Unlock Windows and retry.")); return; }
      try { resolve(JSON.parse(output)); } catch { reject(new Error("Invalid accessibility observation.")); }
    });
  });
}

function maskBitmap(bitmap, width, height, rectangles, geometry) {
  for (const rect of rectangles) {
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) || rect.width < 0 || rect.height < 0) throw new Error("Invalid sensitive-field bounds.");
    const left = Math.max(0, Math.floor((rect.x - geometry.origin.x) * width / geometry.physicalWidth));
    const top = Math.max(0, Math.floor((rect.y - geometry.origin.y) * height / geometry.physicalHeight));
    const right = Math.min(width, Math.ceil((rect.x + rect.width - geometry.origin.x) * width / geometry.physicalWidth));
    const bottom = Math.min(height, Math.ceil((rect.y + rect.height - geometry.origin.y) * height / geometry.physicalHeight));
    for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
      const offset = (y * width + x) * 4;
      bitmap[offset] = 0; bitmap[offset + 1] = 0; bitmap[offset + 2] = 0; bitmap[offset + 3] = 255;
    }
  }
  return bitmap;
}

function createObserver(electron, hostPath) {
  return async signal => {
    const display = electron.screen.getPrimaryDisplay();
    const layout = JSON.stringify(electron.screen.getAllDisplays().map(d => ({ id: d.id, bounds: d.bounds, scale: d.scaleFactor })));
    const origin = electron.screen.dipToScreenPoint({ x: display.bounds.x, y: display.bounds.y });
    const geometry = { origin, physicalWidth: Math.round(display.bounds.width * display.scaleFactor), physicalHeight: Math.round(display.bounds.height * display.scaleFactor) };
    const metadata = await readAccessibility(path.join(path.dirname(hostPath), "observe.ps1"), signal);
    if (!Array.isArray(metadata.sensitive) || !Array.isArray(metadata.labels)) throw new Error("Incomplete privacy metadata.");
    const sources = await electron.desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1280, height: Math.round(1280 * geometry.physicalHeight / geometry.physicalWidth) }, fetchWindowIcons: false });
    const source = sources.find(s => String(s.display_id) === String(display.id));
    if (!source || source.thumbnail.isEmpty()) throw new Error("Screen capture is unavailable.");
    const after = await readAccessibility(path.join(path.dirname(hostPath), "observe.ps1"), signal);
    if (after.process !== metadata.process || after.title !== metadata.title || !Array.isArray(after.sensitive)) throw new Error("Screen changed during privacy masking. Retry the task.");
    const { width, height } = source.thumbnail.getSize();
    const bitmap = source.thumbnail.toBitmap();
    if (bitmap.length !== width * height * 4) throw new Error("Unexpected screenshot format.");
    maskBitmap(bitmap, width, height, [...metadata.sensitive, ...after.sensitive], geometry);
    const masked = electron.nativeImage.createFromBitmap(bitmap, { width, height, scaleFactor: 1 });
    let jpeg = masked.toJPEG(75);
    if (jpeg.length > 300_000) jpeg = masked.toJPEG(50);
    if (jpeg.length > 300_000) throw new Error("Screen capture exceeds the eight-image history budget.");
    return { ...geometry, width, height, layout, image: jpeg.toString("base64"), imageUrl: `data:image/jpeg;base64,${jpeg.toString("base64")}`, fingerprint: crypto.createHash("sha256").update(jpeg).digest("hex"), context: JSON.stringify({ process: metadata.process, title: metadata.title, labels: metadata.labels }).slice(0, 20_000) };
  };
}

module.exports = { createObserver, maskBitmap, readAccessibility };
