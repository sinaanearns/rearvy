"use strict";

const MAX_POINTS = 256;
const GESTURE_TTL_MS = 20_000;
const MAX_HOLD_MS = 30_000;

/** Retains only a deliberate Ctrl+Alt pointer gesture during an active voice session. */
function createPointerGestureTracker({ point, onDraw = () => {}, onClear = () => {}, now = Date.now }) {
  let enabled = false;
  let drawing = false;
  let chordDown = false;
  let points = [];
  let completed = null;
  let beganAt = 0;

  function clear() { drawing = false; points = []; completed = null; onClear(); }
  function sample() {
    if (!drawing) return;
    if (now() - beganAt > MAX_HOLD_MS) { clear(); return; }
    const next = point();
    if (!next || !Number.isFinite(next.x) || !Number.isFinite(next.y)) return;
    const previous = points.at(-1);
    if (previous && Math.hypot(next.x - previous.x, next.y - previous.y) < 6) return;
    if (points.length >= MAX_POINTS) points = points.filter((_, index) => index % 2 === 0);
    points.push({ x: next.x, y: next.y });
    onDraw(points.map((entry) => ({ ...entry })));
  }
  function key(event) {
    const down = enabled && event?.ctrlKey === true && event?.altKey === true && !event.metaKey;
    const began = down && !chordDown;
    chordDown = down;
    if (began && !drawing) {
      drawing = true;
      points = [];
      completed = null;
      beganAt = now();
      sample();
    } else if (!down && drawing) {
      drawing = false;
      completed = points.length ? { points: points.map((entry) => ({ ...entry })), capturedAt: now() } : null;
      points = [];
      onClear();
    }
  }
  return {
    key,
    sample,
    clear,
    /** Points in the trail being drawn, or in the one just finished. */
    size() { return drawing ? points.length : (completed?.points.length ?? 0); },
    setEnabled(next) { enabled = next === true; if (!enabled) { chordDown = false; clear(); } },
    consume() {
      if (drawing && now() - beganAt > MAX_HOLD_MS) { clear(); return null; }
      const result = drawing ? { points: points.map((entry) => ({ ...entry })), capturedAt: now() } : completed;
      if (!result || now() - result.capturedAt > GESTURE_TTL_MS) { clear(); return null; }
      clear();
      return result;
    },
  };
}

const TRAIL_HTML = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<style>html,body{margin:0;height:100%;overflow:hidden;background:transparent}canvas{width:100%;height:100%}</style>
<canvas></canvas><script>
const canvas=document.querySelector('canvas'), drawing=canvas.getContext('2d');
globalThis.drawGesture=(points)=>{canvas.width=innerWidth;canvas.height=innerHeight;
drawing.clearRect(0,0,canvas.width,canvas.height);if(!points.length)return;
drawing.lineCap='round';drawing.lineJoin='round';drawing.strokeStyle='#60a5fa';drawing.lineWidth=4;
drawing.shadowColor='#3b82f6';drawing.shadowBlur=12;drawing.beginPath();
points.forEach((point,index)=>index?drawing.lineTo(point.x,point.y):drawing.moveTo(point.x,point.y));drawing.stroke();
const last=points[points.length-1];drawing.beginPath();drawing.arc(last.x,last.y,9,0,Math.PI*2);drawing.stroke();};
</script>`;

function createPointerGestureTrail({ BrowserWindow, screen }) {
  let win = null;
  let bounds = null;
  let pending = [];
  let ready = false;
  let painting = false;
  let expiry = null;
  function hide() {
    if (expiry) clearTimeout(expiry);
    expiry = null;
    const closing = win;
    win = null;
    bounds = null;
    ready = false;
    pending = [];
    if (closing && !closing.isDestroyed()) closing.destroy();
  }
  async function paint() {
    const current = win;
    if (!current || current.isDestroyed() || !bounds || !ready || painting) return;
    painting = true;
    const batch = pending;
    pending = [];
    const local = batch.map((entry) => ({ x: entry.x - bounds.x, y: entry.y - bounds.y }));
    try { await current.webContents.executeJavaScript(`globalThis.drawGesture(${JSON.stringify(local)})`); } catch { /* The gesture can finish while painting. */ }
    finally { painting = false; if (pending.length) void paint(); }
  }
  function draw(points) {
    if (!points.length) return;
    pending = points;
    if (!win || win.isDestroyed()) {
      bounds = screen.getDisplayNearestPoint(points[0]).bounds;
      win = new BrowserWindow({ ...bounds, show: false, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
      const current = win;
      current.setIgnoreMouseEvents(true);
      current.setAlwaysOnTop(true, "screen-saver");
      current.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      current.webContents.on("will-navigate", (event) => event.preventDefault());
      current.once("ready-to-show", () => {
        if (win !== current || current.isDestroyed()) return;
        ready = true;
        current.showInactive();
        void paint();
      });
      void current.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(TRAIL_HTML)}`).catch(() => { if (win === current) hide(); });
      expiry = setTimeout(hide, MAX_HOLD_MS);
    } else { void paint(); }
  }
  return { draw, hide };
}

module.exports = { GESTURE_TTL_MS, MAX_POINTS, createPointerGestureTracker, createPointerGestureTrail };
