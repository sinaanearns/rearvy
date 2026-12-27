"use strict";

// The blue arc that circles the cursor while Maria reads what the user is
// pointing at. It is a tiny transparent window that ignores the mouse, follows
// the cursor, and removes itself, so it can never get in the user's way.

const RING_SIZE = 76;
const FOLLOW_INTERVAL_MS = 33;
const MAX_VISIBLE_MS = 25_000;

const RING_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
.ring{position:absolute;inset:10px;border-radius:50%;
  background:conic-gradient(from 0deg,rgba(96,165,250,0) 0deg,rgba(96,165,250,0) 190deg,#60a5fa 320deg,#dbeafe 360deg);
  -webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 3px),#000 calc(100% - 2.5px));
  filter:drop-shadow(0 0 5px rgba(59,130,246,.85));animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
</style><div class="ring"></div>`;

/** Window bounds that centre the ring on the cursor, kept inside the display. */
function getRingBounds(cursor, displayBounds, size = RING_SIZE) {
  const half = Math.round(size / 2);
  const x = Math.min(
    displayBounds.x + displayBounds.width - size,
    Math.max(displayBounds.x, Math.round(cursor.x) - half)
  );
  const y = Math.min(
    displayBounds.y + displayBounds.height - size,
    Math.max(displayBounds.y, Math.round(cursor.y) - half)
  );
  return { x, y, width: size, height: size };
}

function createPointerRing({
  BrowserWindow,
  screen,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  let ringWindow = null;
  let followTimer = null;
  let expiryTimer = null;

  function place() {
    if (!ringWindow || ringWindow.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    ringWindow.setBounds(getRingBounds(cursor, display.bounds));
  }

  function hide() {
    if (followTimer !== null) clearIntervalFn(followTimer);
    if (expiryTimer !== null) clearTimeoutFn(expiryTimer);
    followTimer = null;
    expiryTimer = null;
    const closing = ringWindow;
    ringWindow = null;
    if (closing && !closing.isDestroyed()) closing.destroy();
  }

  function show() {
    if (ringWindow && !ringWindow.isDestroyed()) {
      // Already visible: keep it up for another full period.
      if (expiryTimer !== null) clearTimeoutFn(expiryTimer);
      expiryTimer = setTimeoutFn(hide, MAX_VISIBLE_MS);
      return;
    }

    ringWindow = new BrowserWindow({
      width: RING_SIZE,
      height: RING_SIZE,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      hasShadow: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    ringWindow.setIgnoreMouseEvents(true);
    ringWindow.setAlwaysOnTop(true, "screen-saver");
    ringWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    ringWindow.webContents.on("will-navigate", (event) => event.preventDefault());
    place();
    ringWindow.once("ready-to-show", () => {
      if (ringWindow && !ringWindow.isDestroyed()) ringWindow.showInactive();
    });
    void ringWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(RING_HTML)}`).catch(hide);

    followTimer = setIntervalFn(place, FOLLOW_INTERVAL_MS);
    expiryTimer = setTimeoutFn(hide, MAX_VISIBLE_MS);
  }

  return { show, hide, isVisible: () => Boolean(ringWindow && !ringWindow.isDestroyed()) };
}

module.exports = { MAX_VISIBLE_MS, RING_SIZE, createPointerRing, getRingBounds };
