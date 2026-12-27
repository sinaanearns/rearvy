import { themeFor, type DeckTheme } from "./themes";
import type { Motion } from "./templates";
import type { Deck, PresentationDirection, Slide } from "./types";

/**
 * Pure string rendering of slides to HTML. Used by the chat panel (inside a
 * sandboxed iframe) and the web-page export, so what you preview is what you
 * download. Everything interpolated is escaped.
 */

export function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] as string);
}

function seeded(seed: string): () => number {
  let state = 0;
  for (const char of seed) state = (state * 31 + char.charCodeAt(0)) >>> 0;
  return () => ((state = (state * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Concentric rings and nodes in the deck's accent colours; deterministic per slide. */
function motif(seed: string): string {
  const random = seeded(seed);
  const cx = 50 + (random() - 0.5) * 14;
  const cy = 50 + (random() - 0.5) * 14;
  const rings = [18, 30, 42].map((r, i) => `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r}" fill="none" stroke="${i === 1 ? "var(--accent2)" : "var(--accent)"}" stroke-width="0.35" opacity="${(0.55 - i * 0.14).toFixed(2)}"/>`);
  const nodes = [0, 1, 2, 3].map((i) => {
    const angle = random() * Math.PI * 2;
    const r = [18, 30, 42, 30][i];
    const x = cx + Math.cos(angle) * r;
    const y = cy + Math.sin(angle) * r;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.2 + random() * 1.6).toFixed(1)}" fill="${i % 2 ? "var(--accent2)" : "var(--accent)"}"/>`;
  });
  const core = `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="9" fill="var(--accent)" opacity="0.16"/><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3" fill="var(--accent)"/>`;
  return `<svg class="motif" viewBox="0 0 100 100" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${rings.join("")}${nodes.join("")}${core}</svg>`;
}

export const SLIDE_CSS = `
.slide{container-type:inline-size;position:relative;aspect-ratio:16/9;width:100%;overflow:hidden;background:var(--bg);color:var(--ink);font-family:var(--font-body);display:flex;flex-direction:column;padding:5.2cqw 6cqw 4.6cqw;box-sizing:border-box;isolation:isolate;line-height:1.3}
.slide *{box-sizing:border-box}
.slide::before{content:"";position:absolute;inset:0;z-index:-1;background:radial-gradient(54cqw 36cqw at 102% -8%,color-mix(in srgb,var(--accent) 9%,transparent),transparent 64%),radial-gradient(40cqw 28cqw at -6% 112%,color-mix(in srgb,var(--accent2) 7%,transparent),transparent 62%)}
.slide::after{content:"";position:absolute;left:0;right:0;top:0;height:.5cqw;background:linear-gradient(90deg,var(--accent),var(--accent2))}
.slide h1,.slide h2,.slide h3,.slide blockquote,.slide p{margin:0}
.slide h1,.slide h2,.slide h3,.slide blockquote{font-family:var(--font-display);letter-spacing:-.025em}
.slide h2{font-size:3.4cqw;line-height:1.1;font-weight:760;max-width:80cqw;margin-bottom:3cqw}
.slide h3{font-size:1.95cqw;line-height:1.2;font-weight:700}
.slide .eyebrow{display:flex;align-items:center;gap:1cqw;font-size:1.1cqw;font-weight:700;letter-spacing:.2em;color:var(--accent);margin-bottom:1.4cqw;font-family:var(--font-body)}
.slide .eyebrow b{display:block;width:4cqw;height:.18cqw;border-radius:1cqw;background:linear-gradient(90deg,var(--accent),var(--accent2))}
.slide .grad{background:linear-gradient(100deg,var(--accent),var(--accent2));-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent}
.slide footer{position:absolute;left:6cqw;right:6cqw;bottom:2.1cqw;display:flex;justify-content:space-between;font-size:1cqw;letter-spacing:.06em;color:var(--muted);font-weight:500}
.slide .motif{position:absolute;right:2cqw;top:50%;transform:translateY(-50%);width:44cqw;height:44cqw;z-index:-1;opacity:.95}
.slide ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:1.5cqw}
.slide li{font-size:2cqw;line-height:1.38;padding-left:2.6cqw;position:relative}
.slide li::before{content:"";position:absolute;left:0;top:.62em;width:.85cqw;height:.85cqw;border-radius:.25cqw;background:linear-gradient(135deg,var(--accent),var(--accent2));transform:rotate(45deg)}
.slide .card{background:var(--surface);border:1px solid color-mix(in srgb,var(--ink) 11%,transparent);border-radius:1.6cqw;padding:2.3cqw;position:relative;overflow:hidden}
.slide .card::before{content:"";position:absolute;left:2.3cqw;top:0;width:3.4cqw;height:.3cqw;border-radius:0 0 .3cqw .3cqw;background:linear-gradient(90deg,var(--accent),var(--accent2))}
.slide .l-title{flex:1;display:flex;flex-direction:column;justify-content:center;max-width:62cqw;padding-bottom:2cqw}
.slide .l-title h1{font-size:6.2cqw;line-height:1.02;font-weight:800;letter-spacing:-.035em;margin-bottom:2.4cqw}
.slide .rule{width:7cqw;height:.55cqw;border-radius:1cqw;background:linear-gradient(90deg,var(--accent),var(--accent2));margin-bottom:2.4cqw}
.slide .sub{font-size:2.1cqw;line-height:1.4;color:var(--muted);max-width:50cqw}
.slide .l-section{flex:1;display:flex;flex-direction:column;justify-content:center;max-width:62cqw}
.slide .l-section .num{font-size:11cqw;font-weight:800;line-height:1;letter-spacing:-.05em;margin-bottom:1.6cqw}
.slide .l-section h2{font-size:4.6cqw;margin-bottom:1.4cqw}
.slide .bul{display:grid;grid-template-columns:1fr;gap:4cqw;flex:1;align-items:center}
.slide .bul.with-visual{grid-template-columns:1.5fr 1fr}
.slide .visual{position:relative;aspect-ratio:1/1;max-height:30cqw;justify-self:center;width:100%;border-radius:2cqw;background:var(--surface);border:1px solid color-mix(in srgb,var(--ink) 10%,transparent);overflow:hidden}
.slide .visual .motif{position:absolute;inset:0;width:100%;height:100%;transform:none;opacity:1;z-index:0}
.slide .cols{display:grid;grid-template-columns:1fr 1fr;gap:2.4cqw;flex:1;align-content:start}
.slide .cols .card h3{margin-bottom:1.4cqw;color:var(--accent)}
.slide .cols .card h3:empty{display:none}
.slide .cols .card li{font-size:1.8cqw}
.slide .stat-wrap{display:grid;grid-template-columns:1fr 1.15fr;gap:5cqw;align-items:center;flex:1}
.slide .stat .value{font-size:12.5cqw;line-height:1;font-weight:800;letter-spacing:-.05em}
.slide .stat .label{font-size:2cqw;color:var(--muted);margin-top:1.4cqw;line-height:1.35;max-width:32cqw}
.slide .l-quote{flex:1;display:flex;flex-direction:column;justify-content:center;max-width:70cqw}
.slide blockquote{font-size:3.7cqw;line-height:1.2;font-weight:600;letter-spacing:-.02em}
.slide blockquote::before{content:"\\201C";display:block;font-size:10cqw;line-height:.7;margin-bottom:1.2cqw;background:linear-gradient(100deg,var(--accent),var(--accent2));-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent}
.slide .attr{margin-top:2.2cqw;font-size:1.7cqw;color:var(--muted)}
.slide .l-closing{flex:1;display:flex;flex-direction:column;justify-content:center;max-width:64cqw}
.slide .l-closing h2{font-size:5cqw;margin-bottom:2.6cqw}
.slide .agenda{display:grid;grid-template-columns:.8fr 1.4fr;gap:6cqw;flex:1;align-items:center}
.slide .agenda h2{font-size:5cqw;margin:0}
.slide .agenda ol{list-style:none;margin:0;padding:0}
.slide .agenda li{padding:1.5cqw 0;border-bottom:1px solid color-mix(in srgb,var(--ink) 12%,transparent);display:flex;align-items:baseline;gap:2.2cqw;font-size:2.1cqw;font-weight:600}
.slide .agenda li::before{display:none}
.slide .agenda li:last-child{border-bottom:0}
.slide .agenda .n{font-size:1.5cqw;font-weight:700;letter-spacing:.1em;min-width:3.4cqw}
.slide .agenda small{display:block;font-size:1.4cqw;font-weight:400;color:var(--muted);margin-top:.4cqw}
.slide .cards{display:grid;gap:2cqw;flex:1;align-content:start}
.slide .cards .card h3{margin:1.2cqw 0 .9cqw}
.slide .cards .card .n{font-size:1.2cqw;font-weight:700;letter-spacing:.14em;margin-top:.6cqw}
.slide .cards .card p{font-size:1.5cqw;line-height:1.5;color:var(--muted)}
.slide .flow{display:grid;position:relative;flex:1;align-content:center;gap:0}
.slide .flow::before{content:"";position:absolute;top:calc(50% - 7.4cqw);left:2.3cqw;right:2.3cqw;height:.22cqw;border-radius:1cqw;background:linear-gradient(90deg,var(--accent),var(--accent2));opacity:.55}
.slide .step{position:relative;padding-right:2cqw}
.slide .step .dot{width:4.6cqw;height:4.6cqw;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:1.7cqw;font-weight:800;background:var(--bg);border:.25cqw solid var(--accent);color:var(--ink);margin-bottom:2cqw;position:relative;z-index:1}
.slide .step:nth-child(even) .dot{border-color:var(--accent2)}
.slide .step h3{margin-bottom:.9cqw}
.slide .step p{font-size:1.45cqw;line-height:1.5;color:var(--muted)}
.slide .statrow{display:grid;gap:2cqw;flex:1;align-content:center}
.slide .statrow .card{padding:2.6cqw 2.3cqw}
.slide .statrow .figure{font-size:5.6cqw;font-weight:800;letter-spacing:-.045em;line-height:1;margin:1.4cqw 0 1cqw}
.slide .statrow p{font-size:1.5cqw;line-height:1.4;color:var(--muted)}
/* Motion: only on slides that carry data-motion, so thumbnails and print stay still. */
@keyframes rv-fade{from{opacity:0}to{opacity:1}}
@keyframes rv-rise{from{opacity:0;transform:translateY(2.4cqw)}to{opacity:1;transform:none}}
@keyframes rv-zoom{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}
@keyframes rv-slide{from{opacity:0;transform:translateX(-3.4cqw)}to{opacity:1;transform:none}}
@keyframes rv-morph{from{opacity:0;transform:translateY(-50%) scale(1.4) rotate(-16deg)}to{opacity:.95;transform:translateY(-50%) scale(1) rotate(0)}}
.slide[data-motion="fade"]{--mo:rv-fade}
.slide[data-motion="rise"],.slide[data-motion="morph"]{--mo:rv-rise}
.slide[data-motion="zoom"]{--mo:rv-zoom}
.slide[data-motion="slide"]{--mo:rv-slide}
.slide[data-motion]>*:not(.motif):not(footer):not(.badge){animation:var(--mo) .7s cubic-bezier(.2,.7,.2,1) both}
.slide[data-motion]>*:nth-child(2){animation-delay:.07s}
.slide[data-motion]>*:nth-child(3){animation-delay:.14s}
.slide[data-motion]>*:nth-child(4){animation-delay:.21s}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*{animation:var(--mo) .7s cubic-bezier(.2,.7,.2,1) both}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*:nth-child(1){animation-delay:.2s}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*:nth-child(2){animation-delay:.3s}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*:nth-child(3){animation-delay:.4s}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*:nth-child(4){animation-delay:.5s}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*:nth-child(5){animation-delay:.6s}
.slide[data-motion] :is(.cards,.statrow,.flow,.cols,.agenda ol,.bul>ul,.stat-wrap>ul,.l-closing>ul)>*:nth-child(6){animation-delay:.7s}
.slide[data-motion]>.motif{animation:rv-fade 1.4s ease both}
.slide[data-motion="morph"]>.motif{animation:rv-morph 1.2s cubic-bezier(.2,.7,.2,1) both}
.slide[data-motion] .flow::before{transform-origin:left center;animation:rv-line .9s .25s cubic-bezier(.2,.7,.2,1) both}
@keyframes rv-line{from{transform:scaleX(0)}to{transform:scaleX(1)}}
@media (prefers-reduced-motion:reduce){.slide[data-motion],.slide[data-motion] *,.slide[data-motion] *::before{animation:none!important}}
@media print{.slide[data-motion],.slide[data-motion] *,.slide[data-motion] *::before{animation:none!important}}
.slide .badge{position:absolute;top:2cqw;right:3cqw;z-index:3;background:#B45309;color:#fff;font:600 1.05cqw/1 var(--font-body);padding:.65cqw 1.1cqw;border-radius:2cqw;letter-spacing:.04em}
`;

export function themeStyle(theme: DeckTheme): string {
  return `--bg:${theme.bg};--surface:${theme.surface};--ink:${theme.ink};--muted:${theme.muted};--accent:${theme.accent};--accent2:${theme.accent2};--on-accent:${theme.onAccent};--font-display:${theme.fontDisplay};--font-body:${theme.fontBody}`;
}

export type RenderOptions = {
  theme: DeckTheme;
  index: number;
  deckTitle?: string;
  /** Shows the "Needs review" badge (owner views only, never in shared output). */
  showReview?: boolean;
  /** How the slide animates in. Leave unset for a still slide (thumbnails, print, PowerPoint). */
  motion?: Motion | null;
};

const pad = (n: number) => String(n).padStart(2, "0");
const columnsFor = (n: number) => (n <= 3 ? Math.max(n, 1) : n === 4 ? 2 : 3);

export function renderSlideHtml(slide: Slide, options: RenderOptions): string {
  const e = escapeHtml;
  const list = (items: string[]) => `<ul>${items.map((item) => `<li>${e(item)}</li>`).join("")}</ul>`;
  const eyebrow = `<div class="eyebrow">${pad(options.index + 1)}<b></b></div>`;
  const seed = `${options.deckTitle ?? ""}${options.index}${slide.layout}`;
  // Models sometimes fill bullets for an items layout; render those rather than an empty slide.
  const items = slide.items.length ? slide.items : slide.bullets.map((title) => ({ title, body: "" }));
  let body: string;

  switch (slide.layout) {
    case "title":
      body = `<div class="l-title"><div class="rule"></div><h1>${e(slide.title)}</h1><p class="sub">${e(slide.subtitle)}</p></div>${motif(seed)}`;
      break;
    case "section":
      body = `<div class="l-section"><div class="num grad">${pad(options.index)}</div><h2>${e(slide.title)}</h2><p class="sub">${e(slide.subtitle)}</p></div>${motif(seed)}`;
      break;
    case "agenda":
      body = `<div class="agenda"><div><div class="eyebrow">AGENDA<b></b></div><h2>${e(slide.title || "Agenda")}</h2></div><ol>${items
        .map((item, i) => `<li><span class="n grad">${pad(i + 1)}</span><span>${e(item.title)}${item.body ? `<small>${e(item.body)}</small>` : ""}</span></li>`)
        .join("")}</ol></div>`;
      break;
    case "cards":
      body = `${eyebrow}<h2>${e(slide.title)}</h2><div class="cards" style="grid-template-columns:repeat(${columnsFor(items.length)},1fr)">${items
        .map((item, i) => `<div class="card"><div class="n grad">${pad(i + 1)}</div><h3>${e(item.title)}</h3><p>${e(item.body)}</p></div>`)
        .join("")}</div>`;
      break;
    case "process":
      body = `${eyebrow}<h2>${e(slide.title)}</h2><div class="flow" style="grid-template-columns:repeat(${Math.max(items.length, 1)},1fr)">${items
        .map((item, i) => `<div class="step"><div class="dot">${i + 1}</div><h3>${e(item.title)}</h3><p>${e(item.body)}</p></div>`)
        .join("")}</div>`;
      break;
    case "stats":
      body = `${eyebrow}<h2>${e(slide.title)}</h2><div class="statrow" style="grid-template-columns:repeat(${Math.min(Math.max(items.length, 1), 4)},1fr)">${items
        .slice(0, 4)
        .map((item) => `<div class="card"><div class="figure grad">${e(item.title)}</div><p>${e(item.body)}</p></div>`)
        .join("")}</div>`;
      break;
    case "two-column":
      body = `${eyebrow}<h2>${e(slide.title)}</h2><div class="cols">${(["left", "right"] as const)
        .map((side) => `<div class="card"><h3>${e(slide[side].heading)}</h3>${list(slide[side].bullets)}</div>`)
        .join("")}</div>`;
      break;
    case "stat":
      body = `${eyebrow}<h2>${e(slide.title)}</h2><div class="stat-wrap"><div class="stat"><div class="value grad">${e(slide.stat.value)}</div><div class="label">${e(slide.stat.label)}</div></div>${list(slide.bullets)}</div>`;
      break;
    case "quote":
      body = `<div class="l-quote"><blockquote>${e(slide.quote.text)}</blockquote><p class="attr">${e(slide.quote.attribution)}</p></div>`;
      break;
    case "closing":
      body = `<div class="l-closing"><div class="rule"></div><h2>${e(slide.title)}</h2>${list(slide.bullets)}</div>${motif(seed)}`;
      break;
    default: {
      const hasVisual = slide.visual.kind !== "none";
      body = `${eyebrow}<h2>${e(slide.title)}</h2><div class="bul ${hasVisual ? "with-visual" : ""}">${list(slide.bullets)}${hasVisual ? `<div class="visual">${motif(seed)}</div>` : ""}</div>`;
    }
  }
  const badge = options.showReview && slide.review.flag ? `<div class="badge" title="${e(slide.review.reason)}">Needs review</div>` : "";
  const footer = slide.layout === "title" ? "" : `<footer><span>${e(options.deckTitle ?? "")}</span><span>${options.index + 1}</span></footer>`;
  const motion = options.motion ? ` data-motion="${e(options.motion)}"` : "";
  return `<div class="slide"${motion} style="${e(themeStyle(options.theme))}">${body}${badge}${footer}</div>`;
}

/** One slide as a complete document, for a sandboxed iframe. */
export function renderSlideDocument(slide: Slide, options: RenderOptions): string {
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:${options.theme.bg}}${SLIDE_CSS}</style></head><body>${renderSlideHtml(slide, options)}</body></html>`;
}

export function renderDeckDocument(deck: Deck, direction: PresentationDirection | undefined, options: { print?: boolean; motion?: Motion | null } = {}): string {
  const theme = themeFor(direction);
  const frames = deck.slides
    .map((slide, index) => `<section class="frame">${renderSlideHtml(slide, { theme, index, deckTitle: deck.title, motion: options.motion })}</section>`)
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(deck.title)}</title>
<style>${SLIDE_CSS}
body{margin:0;background:#050506;font-family:system-ui,sans-serif}
.frame{width:min(100vw,177.78vh);margin:0 auto;scroll-snap-align:center}
html{scroll-snap-type:y proximity}
.frame:not(.in) .slide *,.frame:not(.in) .slide{animation-play-state:paused!important}
@page{size:13.333in 7.5in;margin:0}
@media print{body{background:#fff}.frame{width:100%;break-after:page}.slide{width:13.333in;height:7.5in;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>${frames}${options.motion ? "<script>(function(){var f=[].slice.call(document.querySelectorAll('.frame'));if(!('IntersectionObserver' in window)){f.forEach(function(x){x.classList.add('in')});return}var o=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting)e.target.classList.add('in')})},{threshold:.55});f.forEach(function(x){o.observe(x)})})()</script>" : ""}${options.print ? "<script>addEventListener('load',function(){setTimeout(function(){print()},300)})</script>" : ""}</body></html>`;
}
