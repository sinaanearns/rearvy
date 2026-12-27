"use strict";

// Maria's guiding pointer (the "Clicky" behaviour): when an answer is about a
// specific control on screen, a small pointer leaves the cursor, glides to each
// place she named and shows a caption, one step at a time. A step marked
// "click" waits until the user really clicks it (Flippy's "tutorials that wait
// for you"). The window covers the display but ignores the mouse and keyboard
// focus, so it can never block a click, and it removes itself when the
// walkthrough ends. The main process drives the steps; the page only draws.

const MAX_TARGETS = 8;
const MAX_SHAPES_PER_STEP = 12;
const MAX_SHAPES_TOTAL = 40;
const MAX_NOTE_CHARS = 90;
const MAX_DETAIL_CHARS = 80;
/** Path data from a model is drawn, so only drawing commands and numbers are accepted. */
const SAFE_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9\s,.\-+eE]+$/;
const MAX_PATH_CHARS = 1_600;
const GUIDE_COLORS = { red: "#f87171", blue: "#60a5fa", green: "#4ade80", yellow: "#facc15", pink: "#f472b6", orange: "#fb923c", purple: "#c084fc" };
// Label pills use a deeper tone of the same colour so their white text stays readable.
const GUIDE_PILLS = { red: "#dc2626", blue: "#2563eb", green: "#16a34a", yellow: "#a16207", pink: "#db2777", orange: "#ea580c", purple: "#7c3aed" };
const NODE_SHAPES = ["box", "ellipse", "pill", "diamond", "hexagon", "cylinder", "cloud", "document"];
const NODE_TONES = ["red", "blue", "green", "amber", "purple", "neutral"];
/** A drawn diagram stays up this long after the last step, unless the user closes it with Esc. */
const DIAGRAM_HOLD_MS = 90_000;
const MAX_LABEL_CHARS = 60;
const LEAD_MS = 250;
const TAIL_MS = 1_200;
const GLIDE_MS = 800;
/** How close, in screen DIPs, a click must land to count as "that control". */
const CLICK_RADIUS = 80;
/** Pause after a correct click so the app can react before the pointer moves on. */
const CLICK_ADVANCE_MS = 500;
/** A click step waits this long, then the walkthrough ends quietly. */
const CLICK_WAIT_MS = 30_000;
const MAX_SESSION_MS = 150_000;

function clampUnit(value) {
  return Math.min(1, Math.max(0, value));
}

function plainText(value, max) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

const isUnit = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;

/** One drawing from the renderer: a known kind, fractions only, plain-text label. */
function sanitizeShape(entry) {
  const shape = sanitizeShapeBody(entry);
  return shape && entry && typeof entry.color === "string" && Object.prototype.hasOwnProperty.call(GUIDE_COLORS, entry.color)
    ? { ...shape, color: entry.color }
    : shape;
}

function sanitizeShapeBody(entry) {
  if (!entry || typeof entry !== "object") return null;
  const label = plainText(entry.label, MAX_NOTE_CHARS);
  switch (entry.kind) {
    case "box":
      return [entry.x, entry.y, entry.w, entry.h].every(isUnit) && entry.w > 0 && entry.h > 0
        ? { kind: "box", x: entry.x, y: entry.y, w: entry.w, h: entry.h, label }
        : null;
    case "arrow":
      return [entry.x1, entry.y1, entry.x2, entry.y2].every(isUnit)
        ? { kind: "arrow", x1: entry.x1, y1: entry.y1, x2: entry.x2, y2: entry.y2, label }
        : null;
    case "circle":
      return [entry.x, entry.y, entry.r].every(isUnit) && entry.r > 0
        ? { kind: "circle", x: entry.x, y: entry.y, r: entry.r, label }
        : null;
    case "note":
      return isUnit(entry.x) && isUnit(entry.y) && label ? { kind: "note", x: entry.x, y: entry.y, label } : null;
    case "highlight":
      return [entry.x, entry.y, entry.w, entry.h].every(isUnit) && entry.w > 0 && entry.h > 0
        ? { kind: "highlight", x: entry.x, y: entry.y, w: entry.w, h: entry.h, label }
        : null;
    case "underline":
      return [entry.x1, entry.y1, entry.x2, entry.y2].every(isUnit)
        ? { kind: "underline", x1: entry.x1, y1: entry.y1, x2: entry.x2, y2: entry.y2, label }
        : null;
    case "path":
      return Array.isArray(entry.points) && entry.points.length >= 2 && entry.points.length <= 12 &&
        entry.points.every((point) => Array.isArray(point) && point.length === 2 && isUnit(point[0]) && isUnit(point[1]))
        ? { kind: "path", points: entry.points.map((point) => [point[0], point[1]]), label }
        : null;
    case "poly":
      return Array.isArray(entry.points) && entry.points.length >= 3 && entry.points.length <= 8 &&
        entry.points.every((point) => Array.isArray(point) && point.length === 2 && isUnit(point[0]) && isUnit(point[1]))
        ? { kind: "poly", points: entry.points.map((point) => [point[0], point[1]]), label }
        : null;
    case "curve":
      return [entry.x1, entry.y1, entry.cx, entry.cy, entry.x2, entry.y2].every(isUnit)
        ? { kind: "curve", x1: entry.x1, y1: entry.y1, cx: entry.cx, cy: entry.cy, x2: entry.x2, y2: entry.y2, label }
        : null;
    case "art":
      return [entry.x, entry.y, entry.w, entry.h].every(isUnit) && entry.w > 0 && entry.h > 0 &&
        typeof entry.d === "string" && entry.d.length > 0 && entry.d.length <= MAX_PATH_CHARS && SAFE_PATH.test(entry.d)
        ? { kind: "art", x: entry.x, y: entry.y, w: entry.w, h: entry.h, d: entry.d.trim(), label, ...(NODE_TONES.includes(entry.tone) ? { tone: entry.tone } : {}) }
        : null;
    case "node":
      return [entry.x, entry.y, entry.w, entry.h].every(isUnit) && entry.w > 0 && entry.h > 0 && label
        ? {
            kind: "node", x: entry.x, y: entry.y, w: entry.w, h: entry.h, label, detail: plainText(entry.detail, MAX_DETAIL_CHARS),
            ...(NODE_SHAPES.includes(entry.shape) ? { shape: entry.shape } : {}),
            ...(NODE_TONES.includes(entry.tone) ? { tone: entry.tone } : {}),
          }
        : null;
    default:
      return null;
  }
}

/**
 * Validates renderer input: at most eight steps with plain-text labels. Default
 * positions are 0..1 fractions of a display; with `pixels` they are
 * window-local DIPs (used by the tour of Maria's own notch). Shapes (fractions
 * only) are bounded per step and overall.
 */
function sanitizeTargets(input, { pixels = false } = {}) {
  if (!Array.isArray(input)) return [];
  const limit = pixels ? 4_000 : 1;
  const targets = [];
  let totalShapes = 0;
  for (const entry of input) {
    if (targets.length >= MAX_TARGETS) break;
    if (!entry || typeof entry !== "object") continue;
    const { x, y } = entry;
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    if (x < 0 || x > limit || y < 0 || y > limit) continue;
    const shapes = [];
    if (!pixels && Array.isArray(entry.shapes)) {
      for (const raw of entry.shapes) {
        if (shapes.length >= MAX_SHAPES_PER_STEP || totalShapes >= MAX_SHAPES_TOTAL) break;
        const shape = sanitizeShape(raw);
        if (shape) {
          shapes.push(shape);
          totalShapes += 1;
        }
      }
    }
    targets.push({
      x,
      y,
      label: plainText(entry.label, MAX_LABEL_CHARS),
      waitForClick: entry.waitForClick === true,
      shapes,
    });
  }
  return targets;
}

/** A drawing in window pixels: positions scale with the display, the radius with its width. */
function toLocalShape(shape, bounds) {
  const local = toLocalShapeBody(shape, bounds);
  return shape.color ? { ...local, color: shape.color } : local;
}

function toLocalShapeBody(shape, bounds) {
  const px = (value) => Math.round(clampUnit(value) * (bounds.width - 1));
  const py = (value) => Math.round(clampUnit(value) * (bounds.height - 1));
  switch (shape.kind) {
    case "box":
      return { kind: "box", x: px(shape.x), y: py(shape.y), w: Math.max(4, Math.round(shape.w * bounds.width)), h: Math.max(4, Math.round(shape.h * bounds.height)), label: shape.label };
    case "arrow":
      return { kind: "arrow", x1: px(shape.x1), y1: py(shape.y1), x2: px(shape.x2), y2: py(shape.y2), label: shape.label };
    case "circle":
      return { kind: "circle", x: px(shape.x), y: py(shape.y), r: Math.max(4, Math.round(shape.r * bounds.width)), label: shape.label };
    case "highlight":
      return { kind: "highlight", x: px(shape.x), y: py(shape.y), w: Math.max(4, Math.round(shape.w * bounds.width)), h: Math.max(4, Math.round(shape.h * bounds.height)), label: shape.label };
    case "underline":
      return { kind: "underline", x1: px(shape.x1), y1: py(shape.y1), x2: px(shape.x2), y2: py(shape.y2), label: shape.label };
    case "path":
      return { kind: "path", points: shape.points.map((point) => [px(point[0]), py(point[1])]), label: shape.label };
    case "poly":
      return { kind: "poly", points: shape.points.map((point) => [px(point[0]), py(point[1])]), label: shape.label };
    case "curve":
      return { kind: "curve", x1: px(shape.x1), y1: py(shape.y1), cx: px(shape.cx), cy: py(shape.cy), x2: px(shape.x2), y2: py(shape.y2), label: shape.label };
    case "art":
      return { kind: "art", x: px(shape.x), y: py(shape.y), w: Math.max(4, Math.round(shape.w * bounds.width)), h: Math.max(4, Math.round(shape.h * bounds.height)), d: shape.d, label: shape.label, ...(shape.tone ? { tone: shape.tone } : {}) };
    case "node":
      return { kind: "node", x: px(shape.x), y: py(shape.y), w: Math.max(4, Math.round(shape.w * bounds.width)), h: Math.max(4, Math.round(shape.h * bounds.height)), label: shape.label, detail: shape.detail || "", ...(shape.shape ? { shape: shape.shape } : {}), ...(shape.tone ? { tone: shape.tone } : {}) };
    default:
      return { kind: "note", x: px(shape.x), y: py(shape.y), label: shape.label };
  }
}

/** Position of a fractional target inside the window that covers `bounds`. */
function toLocalPoint(target, bounds) {
  return {
    x: Math.round(clampUnit(target.x) * (bounds.width - 1)),
    y: Math.round(clampUnit(target.y) * (bounds.height - 1)),
  };
}

/** How long the pointer rests on a step: long enough to read its caption and its drawings. */
function dwellMs(label, shapeChars = 0) {
  const cap = shapeChars > 0 ? 9_000 : 5_000;
  return Math.min(cap, 1_800 + (String(label).length + shapeChars) * 45);
}

function planTimeline(targets) {
  let total = LEAD_MS;
  const steps = targets.map((target) => {
    const shapeChars = (target.shapes || []).reduce((sum, shape) => sum + (shape.label ? shape.label.length : 0) + (shape.detail ? shape.detail.length : 0), 0);
    const dwell = dwellMs(target.label, shapeChars);
    total += GLIDE_MS + (target.waitForClick ? CLICK_WAIT_MS : dwell);
    return { dwell };
  });
  return { steps, totalMs: Math.min(MAX_SESSION_MS, total + TAIL_MS) };
}

function serializeForHtml(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/**
 * The box around every drawn shape (window pixels). Pure and self-contained: its source is also placed inside the
 * overlay page, so the panel behind a diagram is sized by exactly this code. Every kind of shape contributes its
 * corners, and anything unreadable is skipped rather than turning the box into NaN.
 */
function boundsOfShapes(lists) {
  var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  lists.forEach(function (list) {
    list.forEach(function (s) {
      var pts = s.points ? s.points
        : s.kind === "curve" ? [[s.x1, s.y1], [s.cx, s.cy], [s.x2, s.y2]]
        : s.x1 !== undefined ? [[s.x1, s.y1], [s.x2, s.y2]]
        : s.w ? [[s.x, s.y], [s.x + s.w, s.y + s.h]]
        : s.r ? [[s.x - s.r, s.y - s.r], [s.x + s.r, s.y + s.r]]
        : [[s.x, s.y]];
      pts.forEach(function (p) {
        if (isFinite(p[0]) && isFinite(p[1])) {
          x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]);
        }
      });
    });
  });
  return { x0: x0, y0: y0, x1: x1, y1: y1 };
}

function buildGuideHtml({ start, points, labels, clicks = [], shapes = [], diagram = false, backdrop = false }) {
  const plan = serializeForHtml({ start, points, labels, clicks, shapes, glide: GLIDE_MS, diagram, backdrop, colors: GUIDE_COLORS, pills: GUIDE_PILLS });
  return `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font-family:system-ui,"Segoe UI",sans-serif}
#layer{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;filter:drop-shadow(0 0 6px rgba(59,130,246,.55))}
#layer g.step{transition:opacity .5s}
#layer .draw{fill:none;stroke:var(--c,#60a5fa);stroke-width:3;stroke-linecap:round;stroke-linejoin:round;transition:stroke-dashoffset .7s ease}
#layer .fillbox{fill:rgba(59,130,246,.10);opacity:0;transition:opacity .5s}
#layer .fillbox.on{opacity:1}
#layer .hl{fill:var(--c,#facc15);fill-opacity:.32;opacity:0;transition:opacity .5s}
#layer .hl.on{opacity:1}
#layer .col .fillbox{fill:var(--c);fill-opacity:.14}
#layer .col{filter:drop-shadow(0 0 6px var(--c))}
#layer .col .pillbg{fill:var(--p,var(--c));stroke:none}
#layer .col .pilltext{fill:#fff}
#layer .col .pill{filter:drop-shadow(0 3px 7px rgba(0,0,0,.35))}
#layer .ink{stroke-width:4.5}
#layer .head{fill:var(--c,#60a5fa);opacity:0;transition:opacity .3s .5s}
#layer .head.on{opacity:1}
#layer .panel{fill:rgba(6,10,24,.84);stroke:rgba(96,165,250,.45);stroke-width:1.5;opacity:0;transition:opacity .5s}
#layer .panel.on{opacity:1}
#layer .nodebg{fill:rgba(23,37,84,.94);stroke:#60a5fa}
#layer.withart .nodebg{fill:rgba(30,58,138,.55)}
#layer .tone-red .nodebg{fill:rgba(127,29,29,.94)}#layer .tone-red .draw{stroke:#f87171}
#layer .tone-blue .nodebg{fill:rgba(23,37,84,.94)}#layer .tone-blue .draw{stroke:#60a5fa}
#layer .tone-green .nodebg{fill:rgba(20,83,45,.94)}#layer .tone-green .draw{stroke:#4ade80}
#layer .tone-amber .nodebg{fill:rgba(120,53,15,.94)}#layer .tone-amber .draw{stroke:#fbbf24}
#layer .tone-purple .nodebg{fill:rgba(59,7,100,.94)}#layer .tone-purple .draw{stroke:#c084fc}
#layer .tone-neutral .nodebg{fill:rgba(30,41,59,.94)}#layer .tone-neutral .draw{stroke:#cbd5e1}
#layer .art{fill:rgba(59,130,246,.16);stroke:#60a5fa;stroke-width:.9;stroke-linecap:round;stroke-linejoin:round;opacity:0;transition:opacity .6s}
#layer .art.on{opacity:1}
#layer .tone-red .art{fill:rgba(239,68,68,.2);stroke:#f87171}
#layer .tone-blue .art{fill:rgba(59,130,246,.2);stroke:#60a5fa}
#layer .tone-green .art{fill:rgba(34,197,94,.2);stroke:#4ade80}
#layer .tone-amber .art{fill:rgba(245,158,11,.2);stroke:#fbbf24}
#layer .tone-purple .art{fill:rgba(168,85,247,.2);stroke:#c084fc}
#layer .tone-neutral .art{fill:rgba(148,163,184,.16);stroke:#cbd5e1}
#layer .nodelabel{fill:#f8fafc;font-size:16px;font-weight:700;text-anchor:middle}
#layer .nodedetail{fill:#bfdbfe;font-size:12px;font-weight:500;text-anchor:middle}
#layer .nodetxt{opacity:0;transition:opacity .4s .3s}
#layer .nodetxt.on{opacity:1}
#layer .hint{fill:rgba(8,12,24,.94);stroke:rgba(96,165,250,.55);stroke-width:1;opacity:0;transition:opacity .5s .4s}
#layer .hint.on{opacity:1}
#layer .footer{fill:#93c5fd;font-size:12px;font-weight:500;opacity:0;transition:opacity .5s .4s}
#layer .footer.on{opacity:1}
#layer .pillbg{fill:rgba(8,12,24,.94);stroke:rgba(96,165,250,.55);stroke-width:1}
#layer .pilltext{fill:#f1f5f9;font-size:13px;font-weight:600}
#layer .pill{opacity:0;transition:opacity .4s .35s}
#layer .pill.on{opacity:1}
#pointer{position:absolute;left:0;top:0;width:34px;height:34px;margin:-3px 0 0 -3px;opacity:0;
  filter:drop-shadow(0 0 7px rgba(59,130,246,.9));will-change:transform}
#pointer.go{transition:transform var(--glide) cubic-bezier(.45,.05,.2,1),opacity .25s}
#pulse{position:absolute;left:0;top:0;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;
  border:2px solid #60a5fa;opacity:0;pointer-events:none}
#pulse.on{animation:pulse .9s ease-out}
#pulse.hold{animation:pulse 1.4s ease-out infinite}
@keyframes pulse{from{opacity:.9;transform:var(--at) scale(.4)}to{opacity:0;transform:var(--at) scale(1.9)}}
#tip{position:absolute;left:0;top:0;max-width:260px;padding:7px 11px;border-radius:10px;opacity:0;
  background:rgba(8,12,24,.94);color:#f1f5f9;font-size:13px;font-weight:600;line-height:1.3;
  border:1px solid rgba(96,165,250,.55);box-shadow:0 6px 22px rgba(0,0,0,.45);transition:opacity .2s;white-space:normal}
#tip small{display:block;margin-top:2px;color:#93c5fd;font-weight:500;font-size:11px}
@media (prefers-reduced-motion:reduce){#pointer.go{transition:opacity .25s}#pulse.on,#pulse.hold{animation:none}
  #layer .draw,#layer .fillbox,#layer .head,#layer .pill,#layer g.step,#layer .panel,#layer .nodetxt,#layer .footer,#layer .art,#layer .hl{transition:none}}
</style>
<svg id="layer" xmlns="http://www.w3.org/2000/svg"></svg>
<div id="pulse"></div>
<svg id="pointer" viewBox="0 0 34 34" aria-hidden="true"><path d="M4 3 L4 26 L10.5 20.5 L15.5 31 L20 29 L15 19 L24 19 Z" fill="#3b82f6" stroke="#dbeafe" stroke-width="1.6" stroke-linejoin="round"/></svg>
<div id="tip"></div>
<script id="plan" type="application/json">${plan}</script>
<script>
${boundsOfShapes.toString()}
(function(){
  var plan=JSON.parse(document.getElementById("plan").textContent);
  var pointer=document.getElementById("pointer"),tip=document.getElementById("tip"),pulse=document.getElementById("pulse"),layer=document.getElementById("layer");
  var NS="http://www.w3.org/2000/svg";
  var reduce=window.matchMedia&&window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.documentElement.style.setProperty("--glide",(reduce?1:plan.glide)+"ms");
  var groups=[];
  function place(el,x,y){el.style.transform="translate("+x+"px,"+y+"px)"}
  function mk(tag,attrs){var el=document.createElementNS(NS,tag);for(var k in attrs)el.setAttribute(k,attrs[k]);return el}
  function show(el){requestAnimationFrame(function(){requestAnimationFrame(function(){el.classList.add("on")})})}
  function drawOn(el){
    var len=el.getTotalLength?Math.ceil(el.getTotalLength())+2:2000;
    el.style.strokeDasharray=len;el.style.strokeDashoffset=reduce?0:len;
    if(!reduce)requestAnimationFrame(function(){requestAnimationFrame(function(){el.style.strokeDashoffset=0})});
  }
  function wrap(text,max){var words=String(text).split(" "),lines=[],line="";
    words.forEach(function(w){if((line+" "+w).trim().length>max&&line){lines.push(line);line=w}else line=(line+" "+w).trim()});
    if(line)lines.push(line);return lines}
  /* A label on a dark pill, kept inside the window. Text is always set with textContent. */
  function pill(g,text,x,y,max,center){
    var lines=wrap(text,max||26),W=window.innerWidth,H=window.innerHeight;
    var grp=mk("g",{"class":"pill"}),bg=mk("rect",{"class":"pillbg",rx:8}),t=mk("text",{"class":"pilltext"});
    lines.forEach(function(l,i){var ts=mk("tspan",{x:0,dy:i?16:0});ts.textContent=l;t.appendChild(ts)});
    grp.appendChild(bg);grp.appendChild(t);g.appendChild(grp);
    var box=t.getBBox(),w=box.width+18,h=box.height+12;
    if(center)x-=w/2;var px=Math.max(6,Math.min(W-w-6,x)),py=Math.max(6,Math.min(H-h-6,y));
    bg.setAttribute("width",w);bg.setAttribute("height",h);bg.setAttribute("x",-9+box.x);bg.setAttribute("y",box.y-6);
    grp.setAttribute("transform","translate("+(px+9-box.x)+","+(py+6-box.y)+")");
    show(grp);return grp}
  function draw(parent,s){
    var g=parent,el;
    var hex=s.color&&plan.colors[s.color];
    if(hex){g=mk("g",{"class":"col",style:"--c:"+hex+";--p:"+(plan.pills[s.color]||hex)});parent.appendChild(g)}
    if(s.kind==="box"){
      var fill=mk("rect",{"class":"fillbox",x:s.x,y:s.y,width:s.w,height:s.h,rx:8});g.appendChild(fill);show(fill);
      el=mk("rect",{"class":"draw",x:s.x,y:s.y,width:s.w,height:s.h,rx:8});g.appendChild(el);drawOn(el);
      if(s.label)pill(g,s.label,s.x,s.y-30);
    }else if(s.kind==="circle"){
      el=mk("circle",{"class":"draw",cx:s.x,cy:s.y,r:s.r});g.appendChild(el);drawOn(el);
      if(s.label)pill(g,s.label,s.x-s.r,s.y-s.r-32);
    }else if(s.kind==="arrow"){
      var dx=s.x2-s.x1,dy=s.y2-s.y1,len=Math.hypot(dx,dy)||1,ux=dx/len,uy=dy/len,size=14;
      var bx=s.x2-ux*size,by=s.y2-uy*size;
      el=mk("line",{"class":"draw",x1:s.x1,y1:s.y1,x2:bx,y2:by});g.appendChild(el);drawOn(el);
      var head=mk("polygon",{"class":"head",points:s.x2+","+s.y2+" "+(bx-uy*size*.55)+","+(by+ux*size*.55)+" "+(bx+uy*size*.55)+","+(by-ux*size*.55)});
      g.appendChild(head);show(head);
      if(s.label)pill(g,s.label,(s.x1+s.x2)/2,(s.y1+s.y2)/2-(Math.abs(dy)>Math.abs(dx)?12:34),26,true);
    }else if(s.kind==="highlight"){
      var hr=mk("rect",{"class":"hl",x:s.x,y:s.y,width:s.w,height:s.h,rx:4});g.appendChild(hr);show(hr);
      if(s.label)pill(g,s.label,s.x,s.y-30);
    }else if(s.kind==="underline"){
      el=mk("line",{"class":"draw",x1:s.x1,y1:s.y1,x2:s.x2,y2:s.y2,"stroke-width":4});g.appendChild(el);drawOn(el);
      if(s.label)pill(g,s.label,(s.x1+s.x2)/2,Math.max(s.y1,s.y2)+10,26,true);
    }else if(s.kind==="poly"){
      var pts=s.points.map(function(p){return p[0]+","+p[1]}).join(" ");
      var pf=mk("polygon",{"class":"fillbox",points:pts});g.appendChild(pf);show(pf);
      el=mk("polygon",{"class":"draw",points:pts});g.appendChild(el);drawOn(el);
      if(s.label){var top=s.points.reduce(function(a,p){return p[1]<a[1]?p:a});pill(g,s.label,top[0],top[1]-32)}
    }else if(s.kind==="path"){
      /* A smooth ink line (Catmull-Rom through the points) with an arrowhead, like a pen following the shape. */
      var P=s.points,d="M"+P[0][0]+" "+P[0][1];
      for(var i=0;i<P.length-1;i++){
        var p0=P[i-1]||P[i],p1=P[i],p2=P[i+1],p3=P[i+2]||p2;
        d+=" C"+(p1[0]+(p2[0]-p0[0])/6)+" "+(p1[1]+(p2[1]-p0[1])/6)+" "+(p2[0]-(p3[0]-p1[0])/6)+" "+(p2[1]-(p3[1]-p1[1])/6)+" "+p2[0]+" "+p2[1];
      }
      el=mk("path",{"class":"draw ink",d:d});g.appendChild(el);drawOn(el);
      var e=P[P.length-1],b=P[P.length-2],ex=e[0]-b[0],ey=e[1]-b[1],el2=Math.hypot(ex,ey)||1,ux2=ex/el2,uy2=ey/el2,sz=16;
      var bx2=e[0]-ux2*sz,by2=e[1]-uy2*sz;
      var ph=mk("polygon",{"class":"head",points:e[0]+","+e[1]+" "+(bx2-uy2*sz*.55)+","+(by2+ux2*sz*.55)+" "+(bx2+uy2*sz*.55)+","+(by2-ux2*sz*.55)});
      g.appendChild(ph);show(ph);
      if(s.label){var mid=P[Math.floor(P.length/2)];pill(g,s.label,mid[0],mid[1]-38,26,true)}
    }else if(s.kind==="curve"){
      el=mk("path",{"class":"draw",d:"M"+s.x1+" "+s.y1+" Q"+s.cx+" "+s.cy+" "+s.x2+" "+s.y2});g.appendChild(el);drawOn(el);
      var tx=s.x2-s.cx,ty=s.y2-s.cy,tl=Math.hypot(tx,ty)||1,vx=tx/tl,vy=ty/tl,hs=14;
      var hbx=s.x2-vx*hs,hby=s.y2-vy*hs;
      var hd=mk("polygon",{"class":"head",points:s.x2+","+s.y2+" "+(hbx-vy*hs*.55)+","+(hby+vx*hs*.55)+" "+(hbx+vy*hs*.55)+","+(hby-vx*hs*.55)});
      g.appendChild(hd);show(hd);
      if(s.label)pill(g,s.label,s.cx,s.cy-34,26,true);
    }else if(s.kind==="art"){
      var ag=g;
      if(s.tone){ag=mk("g",{"class":"tone-"+s.tone});g.appendChild(ag)}
      var inner=mk("svg",{x:s.x,y:s.y,width:s.w,height:s.h,viewBox:"0 0 100 100",preserveAspectRatio:"xMidYMid meet",overflow:"visible"});
      var ap=mk("path",{"class":"art",d:s.d});inner.appendChild(ap);ag.appendChild(inner);show(ap);
      if(s.label)pill(g,s.label,s.x+s.w/2,s.y+s.h+8,26,true);
    }else if(s.kind==="node"){
      var ng=g;
      if(s.tone){ng=mk("g",{"class":"tone-"+s.tone});g.appendChild(ng)}
      var sh=s.shape||"box",ex=s.x+s.w/2,ey=s.y+s.h/2,X=s.x,Y=s.y,Wd=s.w,Ht=s.h,ry=Math.min(18,Ht*.22);
      function outline(cls){
        var e;
        if(sh==="ellipse")e=mk("ellipse",{"class":cls,cx:ex,cy:ey,rx:Wd/2,ry:Ht/2});
        else if(sh==="pill")e=mk("rect",{"class":cls,x:X,y:Y,width:Wd,height:Ht,rx:Ht/2});
        else if(sh==="diamond")e=mk("polygon",{"class":cls,points:ex+","+Y+" "+(X+Wd)+","+ey+" "+ex+","+(Y+Ht)+" "+X+","+ey});
        else if(sh==="hexagon"){var k=Math.min(Ht/2,Wd/4);e=mk("polygon",{"class":cls,points:(X+k)+","+Y+" "+(X+Wd-k)+","+Y+" "+(X+Wd)+","+ey+" "+(X+Wd-k)+","+(Y+Ht)+" "+(X+k)+","+(Y+Ht)+" "+X+","+ey})}
        else if(sh==="cylinder")e=mk("path",{"class":cls,d:"M"+X+" "+(Y+ry)+" A"+(Wd/2)+" "+ry+" 0 0 1 "+(X+Wd)+" "+(Y+ry)+" L"+(X+Wd)+" "+(Y+Ht-ry)+" A"+(Wd/2)+" "+ry+" 0 0 1 "+X+" "+(Y+Ht-ry)+" Z M"+X+" "+(Y+ry)+" A"+(Wd/2)+" "+ry+" 0 0 0 "+(X+Wd)+" "+(Y+ry)});
        else if(sh==="cloud"){e=mk("svg",{x:X,y:Y,width:Wd,height:Ht,viewBox:"0 0 100 100",preserveAspectRatio:"none",overflow:"visible"});var cp=mk("path",{"class":cls,d:"M26 82 C8 82 2 66 11 54 C13 40 28 33 39 40 C43 20 68 16 76 36 C93 34 99 52 92 65 C97 76 88 82 78 82 Z","vector-effect":"non-scaling-stroke"});e.appendChild(cp);e.__shape=cp}
        else if(sh==="document"){var f=Math.min(18,Wd*.12);e=mk("path",{"class":cls,d:"M"+X+" "+Y+" L"+(X+Wd-f)+" "+Y+" L"+(X+Wd)+" "+(Y+f)+" L"+(X+Wd)+" "+(Y+Ht)+" L"+X+" "+(Y+Ht)+" Z"})}
        else e=mk("rect",{"class":cls,x:X,y:Y,width:Wd,height:Ht,rx:12});
        return e}
      var nb=outline("fillbox nodebg");ng.appendChild(nb);show(nb.__shape||nb);
      el=outline("draw");ng.appendChild(el);drawOn(el.__shape||el);
      var cx=s.x+s.w/2,maxc=Math.max(8,Math.floor(s.w/9)),ll=wrap(s.label,maxc),dl=s.detail?wrap(s.detail,Math.max(10,Math.floor(s.w/7))):[];
      var total=ll.length*19+(dl.length?dl.length*15+4:0),ty=s.y+(s.h-total)/2+14+(sh==="cylinder"?ry*.8:sh==="cloud"?Ht*.1:0);
      var tg=mk("g",{"class":"nodetxt"});
      ll.forEach(function(l,i){var t=mk("text",{"class":"nodelabel",x:cx,y:ty+i*19});t.textContent=l;tg.appendChild(t)});
      dl.forEach(function(l,i){var t=mk("text",{"class":"nodedetail",x:cx,y:ty+ll.length*19+4+i*15});t.textContent=l;tg.appendChild(t)});
      g.appendChild(tg);show(tg);
    }else{
      pill(g,s.label,s.x,s.y,30);
    }
  }
  /* A diagram sits on a dark panel sized to what it will draw, with a hint that Esc closes it. */
  function panel(){
    var box=boundsOfShapes(plan.shapes),x0=box.x0,y0=box.y0,x1=box.x1,y1=box.y1;
    if(x0>x1)return;
    var pad=36,W=window.innerWidth,H=window.innerHeight;
    x0=Math.max(8,x0-pad);y0=Math.max(8,y0-pad-24);x1=Math.min(W-8,x1+pad);y1=Math.min(H-8,y1+pad+22);
    var r=mk("rect",{"class":"panel",x:x0,y:y0,width:x1-x0,height:y1-y0,rx:18});layer.insertBefore(r,layer.firstChild);show(r);
    var f=mk("text",{"class":"footer",x:x1-16,y:y1-12,"text-anchor":"end"});f.textContent="Esc to close";layer.appendChild(f);show(f);
  }
  function showTip(i,x,y){
    var label=plan.labels[i],click=plan.clicks[i];
    if(!label&&!click){tip.style.opacity="0";return}
    tip.textContent=label||"Click here";
    var hint=[];
    if(plan.points.length>1)hint.push("Step "+(i+1)+" of "+plan.points.length);
    if(click)hint.push("Click it to continue");
    if(hint.length){var s=document.createElement("small");s.textContent=hint.join(" · ");tip.appendChild(s)}
    var w=tip.offsetWidth,h=tip.offsetHeight,W=window.innerWidth,H=window.innerHeight;
    var tx=x+30,ty=y+22;
    if(tx+w>W-8)tx=Math.max(8,x-w-14);
    if(ty+h>H-8)ty=Math.max(8,y-h-18);
    place(tip,tx,ty);tip.style.opacity="1";
  }
  /* Without a backdrop, a small pill under the drawing says how to remove it. */
  function hint(){
    var box=boundsOfShapes(plan.shapes);
    if(box.x0>box.x1)return;
    var W=window.innerWidth,H=window.innerHeight;
    var g=mk("g",{"class":"hintgroup"});layer.appendChild(g);
    var t=mk("text",{"class":"pilltext",x:0,y:0});t.textContent="Esc to close";t.setAttribute("fill","#bfdbfe");t.style.fontSize="12px";g.appendChild(t);
    var bb=t.getBBox(),w=bb.width+20,h=bb.height+10;
    var x=Math.min(W-w-10,Math.max(10,box.x1-w)),y=Math.min(H-h-10,box.y1+14);
    var bg=mk("rect",{"class":"hint",x:x,y:y,width:w,height:h,rx:h/2});g.insertBefore(bg,t);
    t.setAttribute("x",x+10-bb.x);t.setAttribute("y",y+5-bb.y);
    show(bg);
  }
  window.__start=function(){
    if(plan.shapes.some(function(l){return l.some(function(s){return s.kind==="art"})}))layer.classList.add("withart");
    if(plan.diagram){if(plan.backdrop)panel();else hint()}
    place(pointer,plan.start.x,plan.start.y);
    setTimeout(function(){pointer.classList.add("go");pointer.style.opacity="1"},40);
  };
  window.__go=function(i){
    var p=plan.points[i];if(!p)return;
    tip.style.opacity="0";pulse.classList.remove("on","hold");
    if(!plan.diagram)groups.forEach(function(g){g.style.opacity=".3"});
    place(pointer,p.x,p.y);
    setTimeout(function(){
      pulse.style.setProperty("--at","translate("+p.x+"px,"+p.y+"px)");place(pulse,p.x,p.y);
      void pulse.offsetWidth;pulse.classList.add(plan.clicks[i]?"hold":"on");
      showTip(i,p.x,p.y);
      var list=plan.shapes[i]||[];
      if(list.length){
        var g=mk("g",{"class":"step"});layer.appendChild(g);groups.push(g);
        list.forEach(function(s,n){setTimeout(function(){draw(g,s)},reduce?0:n*260)});
      }
    },reduce?60:plan.glide);
  };
  window.__end=function(){
    tip.style.opacity="0";pointer.style.opacity="0";pulse.classList.remove("on","hold");
    groups.forEach(function(g){g.style.opacity="0"});
  };
  /* A finished diagram stays; only the pointer leaves. */
  window.__rest=function(){tip.style.opacity="0";pointer.style.opacity="0";pulse.classList.remove("on","hold")};
})();
</script>`;
}

function createPointerGuide({
  BrowserWindow,
  screen,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
}) {
  let guideWindow = null;
  let session = 0;
  let timers = [];
  let awaiting = null;
  let advance = () => undefined;

  function later(callback, ms) {
    const id = setTimeoutFn(callback, ms);
    timers.push(id);
    return id;
  }

  function clearTimers() {
    for (const id of timers) clearTimeoutFn(id);
    timers = [];
  }

  function hide() {
    session += 1;
    clearTimers();
    awaiting = null;
    advance = () => undefined;
    const closing = guideWindow;
    guideWindow = null;
    if (closing && !closing.isDestroyed()) closing.destroy();
  }

  /** Runs the steps in order; a click step waits for notifyClick. */
  function drive(window, token, clean, screenPoints, plan, hold) {
    const exec = (code) => {
      if (token !== session || window.isDestroyed()) return;
      void Promise.resolve(window.webContents.executeJavaScript(code)).catch(() => undefined);
    };
    const step = (index) => {
      if (token !== session) return;
      if (index >= clean.length) {
        if (hold) {
          // The diagram stays up for the user to read; Esc (or the hold timer) removes it.
          exec("window.__rest()");
          later(hide, DIAGRAM_HOLD_MS);
          return;
        }
        exec("window.__end()");
        later(hide, TAIL_MS);
        return;
      }
      exec(`window.__go(${index})`);
      if (clean[index].waitForClick) {
        awaiting = { index, point: screenPoints[index] };
        later(hide, GLIDE_MS + CLICK_WAIT_MS);
      } else {
        later(() => step(index + 1), GLIDE_MS + plan.steps[index].dwell);
      }
    };
    advance = step;
    exec("window.__start()");
    later(() => step(0), LEAD_MS);
  }

  /**
   * Plays a walkthrough. `displayId` is the display that was captured, so the
   * fractions land on the screen Maria actually looked at. With `origin`, the
   * targets are window-local DIPs from that screen position instead.
   * Returns false when there is nothing valid to show.
   */
  function show({ targets, displayId, origin = null, diagram = false, backdrop = false }) {
    const pixels = !diagram && Boolean(origin && Number.isFinite(origin.x) && Number.isFinite(origin.y));
    const clean = sanitizeTargets(targets, { pixels });
    if (clean.length === 0) return false;
    hide();

    const displays = typeof screen.getAllDisplays === "function" ? screen.getAllDisplays() : [];
    const cursor = screen.getCursorScreenPoint();
    let display;
    let screenPoints;
    if (pixels) {
      screenPoints = clean.map((target) => ({ x: origin.x + target.x, y: origin.y + target.y }));
      display = screen.getDisplayNearestPoint(screenPoints[0]);
    } else {
      display = displays.find((entry) => String(entry.id) === String(displayId)) || screen.getDisplayNearestPoint(cursor);
      screenPoints = clean.map((target) => {
        const local = toLocalPoint(target, display.bounds);
        return { x: display.bounds.x + local.x, y: display.bounds.y + local.y };
      });
    }
    const bounds = display.bounds;
    const localPoints = screenPoints.map((point) => ({
      x: Math.min(bounds.width - 1, Math.max(0, point.x - bounds.x)),
      y: Math.min(bounds.height - 1, Math.max(0, point.y - bounds.y)),
    }));

    const plan = planTimeline(clean);
    const insideDisplay = cursor.x >= bounds.x && cursor.y >= bounds.y &&
      cursor.x < bounds.x + bounds.width && cursor.y < bounds.y + bounds.height;
    const start = insideDisplay
      ? { x: cursor.x - bounds.x, y: cursor.y - bounds.y }
      : toLocalPoint({ x: 0.5, y: 0.5 }, bounds);

    guideWindow = new BrowserWindow({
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
    const created = guideWindow;
    const token = session;
    created.setIgnoreMouseEvents(true);
    created.setAlwaysOnTop(true, "screen-saver");
    created.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    created.webContents.on("will-navigate", (event) => event.preventDefault());
    created.once("ready-to-show", () => {
      if (!created.isDestroyed()) created.showInactive();
    });
    const html = buildGuideHtml({
      start,
      points: localPoints,
      labels: clean.map((target) => target.label),
      clicks: clean.map((target) => target.waitForClick),
      shapes: clean.map((target) => (pixels ? [] : target.shapes.map((shape) => toLocalShape(shape, bounds)))),
      diagram,
      backdrop: diagram && backdrop,
    });
    later(hide, diagram ? plan.totalMs + DIAGRAM_HOLD_MS : plan.totalMs);
    void Promise.resolve(created.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`))
      .then(() => drive(created, token, clean, screenPoints, plan, diagram))
      .catch(hide);
    return true;
  }

  /** A real click at a screen position (DIPs). True when it completed a waiting step. */
  function notifyClick(point) {
    if (!awaiting || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    if (Math.hypot(point.x - awaiting.point.x, point.y - awaiting.point.y) > CLICK_RADIUS) return false;
    const { index } = awaiting;
    const token = session;
    awaiting = null;
    // The long "give up" timer is replaced by the move to the next step.
    clearTimers();
    later(() => {
      if (token === session) advance(index + 1);
    }, CLICK_ADVANCE_MS);
    return true;
  }

  return {
    show,
    hide,
    notifyClick,
    isVisible: () => Boolean(guideWindow && !guideWindow.isDestroyed()),
    isAwaitingClick: () => awaiting !== null,
  };
}

module.exports = {
  CLICK_ADVANCE_MS,
  CLICK_RADIUS,
  CLICK_WAIT_MS,
  GLIDE_MS,
  DIAGRAM_HOLD_MS,
  MAX_SESSION_MS,
  MAX_SHAPES_PER_STEP,
  MAX_SHAPES_TOTAL,
  MAX_TARGETS,
  boundsOfShapes,
  buildGuideHtml,
  createPointerGuide,
  dwellMs,
  planTimeline,
  sanitizeShape,
  sanitizeTargets,
  toLocalPoint,
  toLocalShape,
};
