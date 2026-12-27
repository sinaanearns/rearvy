// Read-only Electron qualification. No image, text, or window title is logged.
const { app, screen, desktopCapturer, nativeImage } = require("electron");
const path = require("node:path");
const { createRequire } = require("node:module");
const desktopRequire = createRequire(path.resolve(__dirname, "../../desktop-app/package.json"));
const { createObserver } = require("../../desktop-app/lib/computer-use-observation.cjs");
app.setPath("userData", path.resolve(__dirname, "../../desktop-app/.generated/agent-s-probe-profile"));
app.whenReady().then(async () => {
  try {
    const robot = desktopRequire("robotjs");
    const position = robot.getMousePos();
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y)) throw new Error("Input position cannot be read");
    const observation = await createObserver({ screen, desktopCapturer, nativeImage }, path.resolve(__dirname, "../../desktop-app/agent-s/host.py"))(new AbortController().signal);
    console.log(JSON.stringify({ nativeInput: true, screenCapture: true, masking: true, width: observation.width, height: observation.height }));
    app.exit(0);
  } catch (error) { console.error(error.message); app.exit(1); }
});
