"use strict";

// Maria's own cursor ("Clicky's extra mouse"). While Maria operates the
// computer for the user, a labelled pointer glides to every place she moves or
// clicks, so you can see what she is doing. It only exists while she is
// acting: a short while after her last move the window is destroyed, and it is
// never shown just because she is idle. The window ignores the mouse and
// keyboard focus, so it can never block a click.

const IDLE_HIDE_MS = 2_500;
const MAX_VISIBLE_MS = 5 * 60_000;
/** How long the pointer takes to arrive; the caller waits this long before the real click. */
const GLIDE_MS = 420;

const CURSOR_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:system-ui,"Segoe UI",sans-serif}
#c{position:absolute;left:0;top:0;opacity:0;will-change:transform;pointer-events:none;
  transition:transform ${GLIDE_MS}ms cubic-bezier(.45,.05,.2,1),opacity .25s;filter:drop-shadow(0 0 8px rgba(192,132,252,.85))}
#c svg{display:block;width:30px;height:30px;margin:-3px 0 0 -3px}
#c b{position:absolute;left:26px;top:22px;padding:3px 9px;border-radius:9px;background:#c084fc;color:#0b1020;
  font-size:12px;font-weight:700;letter-spacing:.02em;white-space:nowrap}
#r{position:absolute;left:0;top:0;width:40px;height:40px;margin:-20px 0 0 -20px;border-radius:50%;
  border:3px solid #c084fc;opacity:0;pointer-events:none}
#r.on{animation:r .6s ease-out}
@keyframes r{from{opacity:.95;transform:var(--at) scale(.4)}to{opacity:0;transform:var(--at) scale(1.8)}}
@media (prefers-reduced-motion:reduce){#c{transition:opacity .25s}#r.on{animation:none}}
</style>
<div id="r"></div>
<div id="c"><svg viewBox="0 0 34 34" aria-hidden="true"><path d="M4 3 L4 26 L10.5 20.5 L15.5 31 L20 29 L15 19 L24 19 Z" fill="#c084fc" stroke="#f3e8ff" stroke-width="1.6" stroke-linejoin="round"/></svg><b>Maria</b></div>
<script>
(function(){
  var c=document.getElementById("c"),r=document.getElementById("r"),placed=false;
  window.__move=function(x,y,click){
    if(!placed){c.style.transition="none";c.style.transform="translate("+x+"px,"+y+"px)";void c.offsetWidth;c.style.transition="";placed=true}
    c.style.opacity="1";c.style.transform="translate("+x+"px,"+y+"px)";
    if(click){setTimeout(function(){r.style.setProperty("--at","translate("+x+"px,"+y+"px)");r.style.left="0";r.style.top="0";
      r.style.transform="translate("+x+"px,"+y+"px)";r.classList.remove("on");void r.offsetWidth;r.classList.add("on")},${GLIDE_MS - 40})}
  };
})();
</script>`;

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function createAgentCursor({
  BrowserWindow,
  screen,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  let cursorWindow = null;
  let ready = Promise.resolve();
  let displayId = null;
  let idleTimer = null;
  let maxTimer = null;
  let generation = 0;

  function toDip(point) {
    try {
      return process.platform === "win32" && typeof screen.screenToDipPoint === "function"
        ? screen.screenToDipPoint(point)
        : point;
    } catch {
      return point;
    }
  }

  function hide() {
    generation += 1;
    if (idleTimer) clearTimeoutFn(idleTimer);
    if (maxTimer) clearTimeoutFn(maxTimer);
    idleTimer = null;
    maxTimer = null;
    const closing = cursorWindow;
    cursorWindow = null;
    displayId = null;
    ready = Promise.resolve();
    if (closing && !closing.isDestroyed()) closing.destroy();
  }

  function open(display) {
    const bounds = display.bounds;
    const window = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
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
    window.setIgnoreMouseEvents(true);
    window.setAlwaysOnTop(true, "screen-saver");
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.once("ready-to-show", () => {
      if (!window.isDestroyed()) window.showInactive();
    });
    cursorWindow = window;
    displayId = display.id;
    ready = Promise.resolve(window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(CURSOR_HTML)}`)).catch(() => undefined);
    maxTimer = setTimeoutFn(hide, MAX_VISIBLE_MS);
  }

  /**
   * Glides Maria's cursor to a screen position (physical pixels, as the automation uses) and, for a click,
   * shows a ripple. Resolves after the glide so the caller can click once the pointer has arrived.
   */
  async function point({ x, y, click = false }) {
    if (!finite(x) || !finite(y)) return false;
    const dip = toDip({ x: Math.round(x), y: Math.round(y) });
    const display = screen.getDisplayNearestPoint(dip);
    if (!cursorWindow || cursorWindow.isDestroyed() || displayId !== display.id) {
      hide();
      open(display);
    }
    const target = cursorWindow;
    const token = generation;
    if (idleTimer) clearTimeoutFn(idleTimer);
    idleTimer = setTimeoutFn(hide, IDLE_HIDE_MS + GLIDE_MS);
    const localX = Math.min(display.bounds.width - 1, Math.max(0, dip.x - display.bounds.x));
    const localY = Math.min(display.bounds.height - 1, Math.max(0, dip.y - display.bounds.y));
    await ready;
    if (token !== generation || target.isDestroyed()) return false;
    void Promise.resolve(target.webContents.executeJavaScript(`window.__move(${localX},${localY},${click ? "true" : "false"})`)).catch(() => undefined);
    await new Promise((resolve) => setTimeoutFn(resolve, GLIDE_MS));
    return true;
  }

  return { point, hide, isVisible: () => Boolean(cursorWindow && !cursorWindow.isDestroyed()) };
}

module.exports = { GLIDE_MS, IDLE_HIDE_MS, createAgentCursor };
