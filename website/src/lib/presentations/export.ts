import { renderDeckDocument } from "./render";
import type { Motion } from "./templates";
import { themeFor } from "./themes";
import {
  PRESENTATION_FORMATS,
  type Deck,
  type PresentationDirection,
  type PresentationFile,
  type PresentationFormat,
} from "./types";

export type Citation = { name: string; excerpt: string };
export type CitationMap = Record<string, Citation>;

const FORMAT_META: Record<PresentationFormat, { label: string; ext: string; mime: string }> = {
  pptx: { label: "PowerPoint", ext: "pptx", mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" },
  html: { label: "Web page", ext: "html", mime: "text/html;charset=utf-8" },
  markdown: { label: "Markdown (outline, notes, sources)", ext: "md", mime: "text/markdown;charset=utf-8" },
};

export function normalizePresentationFormats(formats?: readonly string[] | null): PresentationFormat[] {
  const picked = (formats ?? []).filter((format): format is PresentationFormat => (PRESENTATION_FORMATS as readonly string[]).includes(format));
  return picked.length ? [...new Set(picked)] : ["pptx"];
}

export function safeFileBase(title: string): string {
  return (title.replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "presentation");
}

export function exportMarkdown(deck: Deck, citations: CitationMap = {}): string {
  const out: string[] = [`# ${deck.title}`, ""];
  deck.slides.forEach((slide, index) => {
    out.push(`## ${index + 1}. ${slide.title || slide.layout}`);
    if (slide.subtitle) out.push(`*${slide.subtitle}*`);
    if (slide.stat.value) out.push(`**${slide.stat.value}** — ${slide.stat.label}`);
    if (slide.quote.text) out.push(`> ${slide.quote.text}${slide.quote.attribution ? ` — ${slide.quote.attribution}` : ""}`);
    for (const bullet of slide.bullets) out.push(`- ${bullet}`);
    slide.items.forEach((item, i) => out.push(slide.layout === "stats" ? `- **${item.title}** — ${item.body}` : `${i + 1}. **${item.title}**${item.body ? ` — ${item.body}` : ""}`));
    for (const side of ["left", "right"] as const) {
      if (slide[side].heading) out.push("", `**${slide[side].heading}**`);
      for (const bullet of slide[side].bullets) out.push(`- ${bullet}`);
    }
    if (slide.notes) out.push("", `Speaker notes: ${slide.notes}`);
    const names = [...new Set(slide.sourceRefs.map((id) => citations[id]?.name).filter(Boolean))];
    if (names.length) out.push("", `Sources: ${names.join("; ")}`);
    if (slide.review.flag) out.push("", `Needs review: ${slide.review.reason}`);
    out.push("");
  });
  if (deck.assumptions.length) out.push("## Assumptions", ...deck.assumptions.map((a) => `- ${a}`), "");
  return out.join("\n");
}

async function exportPptx(deck: Deck, direction: PresentationDirection | undefined): Promise<Buffer> {
  const { default: Pptx } = await import("pptxgenjs");
  const theme = themeFor(direction);
  const color = (hex: string) => hex.replace("#", "");
  const pptx = new Pptx();
  pptx.layout = "LAYOUT_WIDE"; // 13.33 x 7.5 in
  pptx.title = deck.title;
  const total = deck.slides.length;

  deck.slides.forEach((slide, index) => {
    const page = pptx.addSlide();
    page.background = { color: color(theme.bg) };
    page.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: 13.33, h: 0.07, fill: { color: color(theme.accent) }, line: { color: color(theme.accent), transparency: 100 } });
    const heading = (text: string, size = 32, y = 0.6) =>
      page.addText(text, { x: 0.8, y, w: 11.7, h: 1.1, fontFace: theme.pptxDisplay, fontSize: size, bold: true, color: color(theme.ink), valign: "top", fit: "shrink" });
    const bullets = (items: string[], x: number, y: number, w: number, h: number, size = 20) => {
      if (!items.length) return;
      page.addText(
        items.map((text) => ({ text, options: { bullet: { code: "25CF" }, breakLine: true } })),
        { x, y, w, h, fontFace: theme.pptxBody, fontSize: size, color: color(theme.ink), valign: "top", paraSpaceAfter: 10, fit: "shrink" }
      );
    };

    switch (slide.layout) {
      case "title":
        page.addShape(pptx.ShapeType.ellipse, { x: 9.3, y: -1.4, w: 5.6, h: 5.6, fill: { color: color(theme.accent), transparency: 88 }, line: { color: color(theme.accent), transparency: 100 } });
        page.addText(slide.title, { x: 0.9, y: 2.2, w: 9.5, h: 1.8, fontFace: theme.pptxDisplay, fontSize: 46, bold: true, color: color(theme.ink), valign: "bottom", fit: "shrink" });
        page.addText(slide.subtitle, { x: 0.9, y: 4.2, w: 9.5, h: 0.9, fontFace: theme.pptxBody, fontSize: 20, color: color(theme.muted), valign: "top" });
        break;
      case "section":
        page.addText(slide.title, { x: 0.9, y: 2.8, w: 10, h: 1.4, fontFace: theme.pptxDisplay, fontSize: 40, bold: true, color: color(theme.ink), fit: "shrink" });
        page.addText(slide.subtitle, { x: 0.9, y: 4.3, w: 10, h: 0.8, fontFace: theme.pptxBody, fontSize: 20, color: color(theme.muted) });
        break;
      case "two-column":
        heading(slide.title);
        (["left", "right"] as const).forEach((side, i) => {
          const x = i === 0 ? 0.8 : 6.85;
          page.addShape(pptx.ShapeType.roundRect, { x, y: 1.9, w: 5.7, h: 4.9, fill: { color: color(theme.surface) }, line: { color: color(theme.surface) }, rectRadius: 0.15 });
          if (slide[side].heading) page.addText(slide[side].heading, { x: x + 0.3, y: 2.05, w: 5.1, h: 0.5, fontFace: theme.pptxDisplay, fontSize: 18, bold: true, color: color(theme.muted) });
          bullets(slide[side].bullets, x + 0.3, slide[side].heading ? 2.7 : 2.2, 5.1, 3.9, 17);
        });
        break;
      case "stat":
        heading(slide.title);
        page.addText(slide.stat.value, { x: 0.8, y: 2.3, w: 5.5, h: 2, fontFace: theme.pptxDisplay, fontSize: 72, bold: true, color: color(theme.accent), fit: "shrink" });
        page.addText(slide.stat.label, { x: 0.8, y: 4.4, w: 5.5, h: 1.4, fontFace: theme.pptxBody, fontSize: 18, color: color(theme.muted), valign: "top" });
        bullets(slide.bullets, 6.9, 2.3, 5.6, 4, 20);
        break;
      case "quote":
        page.addText(`“${slide.quote.text}”`, { x: 1.2, y: 1.8, w: 10.9, h: 3.2, fontFace: theme.pptxDisplay, fontSize: 34, italic: true, color: color(theme.ink), valign: "middle", fit: "shrink" });
        page.addText(slide.quote.attribution, { x: 1.2, y: 5.2, w: 10.9, h: 0.6, fontFace: theme.pptxBody, fontSize: 16, color: color(theme.muted) });
        break;
      case "closing":
        heading(slide.title, 38, 1.2);
        bullets(slide.bullets, 0.8, 2.8, 10, 3.8, 22);
        break;
      case "agenda": {
        page.addText("AGENDA", { x: 0.8, y: 0.8, w: 4, h: 0.4, fontFace: theme.pptxBody, fontSize: 12, bold: true, charSpacing: 4, color: color(theme.accent) });
        page.addText(slide.title || "Agenda", { x: 0.8, y: 1.3, w: 4.2, h: 1.6, fontFace: theme.pptxDisplay, fontSize: 40, bold: true, color: color(theme.ink), valign: "top", fit: "shrink" });
        const rows = slide.items.length ? slide.items : slide.bullets.map((title) => ({ title, body: "" }));
        rows.slice(0, 6).forEach((item, i) => {
          const y = 1.0 + i * 0.95;
          page.addText(String(i + 1).padStart(2, "0"), { x: 5.5, y, w: 0.9, h: 0.6, fontFace: theme.pptxBody, fontSize: 14, bold: true, color: color(theme.accent), valign: "middle" });
          page.addText(item.body ? [{ text: item.title, options: { bold: true, fontSize: 20, breakLine: true } }, { text: item.body, options: { fontSize: 12, color: color(theme.muted) } }] : item.title, { x: 6.4, y, w: 6.2, h: 0.8, fontFace: theme.pptxBody, fontSize: 20, bold: true, color: color(theme.ink), valign: "middle", fit: "shrink" });
          page.addShape(pptx.ShapeType.line, { x: 5.5, y: y + 0.85, w: 7.1, h: 0, line: { color: color(theme.muted), width: 0.5, transparency: 70 } });
        });
        break;
      }
      case "cards": {
        heading(slide.title);
        const rows = (slide.items.length ? slide.items : slide.bullets.map((title) => ({ title, body: "" }))).slice(0, 6);
        const perRow = rows.length <= 3 ? Math.max(rows.length, 1) : rows.length === 4 ? 2 : 3;
        const w = (11.7 - (perRow - 1) * 0.3) / perRow;
        const h = rows.length > perRow ? 2.35 : 3.6;
        rows.forEach((item, i) => {
          const x = 0.8 + (i % perRow) * (w + 0.3);
          const y = 1.95 + Math.floor(i / perRow) * (h + 0.3);
          page.addShape(pptx.ShapeType.roundRect, { x, y, w, h, fill: { color: color(theme.surface) }, line: { color: color(theme.muted), width: 0.5, transparency: 75 }, rectRadius: 0.12 });
          page.addShape(pptx.ShapeType.rect, { x: x + 0.3, y, w: 0.55, h: 0.05, fill: { color: color(theme.accent) }, line: { color: color(theme.accent), transparency: 100 } });
          page.addText(String(i + 1).padStart(2, "0"), { x: x + 0.3, y: y + 0.2, w: 1, h: 0.3, fontFace: theme.pptxBody, fontSize: 10, bold: true, color: color(theme.accent) });
          page.addText(item.title, { x: x + 0.3, y: y + 0.55, w: w - 0.6, h: 0.7, fontFace: theme.pptxDisplay, fontSize: 18, bold: true, color: color(theme.ink), valign: "top", fit: "shrink" });
          page.addText(item.body, { x: x + 0.3, y: y + 1.25, w: w - 0.6, h: h - 1.45, fontFace: theme.pptxBody, fontSize: 13, color: color(theme.muted), valign: "top", fit: "shrink" });
        });
        break;
      }
      case "process": {
        heading(slide.title);
        const rows = (slide.items.length ? slide.items : slide.bullets.map((title) => ({ title, body: "" }))).slice(0, 6);
        const n = Math.max(rows.length, 1);
        const w = 11.7 / n;
        page.addShape(pptx.ShapeType.line, { x: 0.8 + 0.35, y: 3.05, w: 11.7 - w + 0.1, h: 0, line: { color: color(theme.accent), width: 2, transparency: 45 } });
        rows.forEach((item, i) => {
          const x = 0.8 + i * w;
          page.addShape(pptx.ShapeType.ellipse, { x, y: 2.7, w: 0.7, h: 0.7, fill: { color: color(theme.bg) }, line: { color: color(i % 2 ? theme.accent2 : theme.accent), width: 2.5 } });
          page.addText(String(i + 1), { x, y: 2.7, w: 0.7, h: 0.7, fontFace: theme.pptxBody, fontSize: 16, bold: true, color: color(theme.ink), align: "center", valign: "middle" });
          page.addText(item.title, { x, y: 3.65, w: w - 0.2, h: 0.8, fontFace: theme.pptxDisplay, fontSize: 16, bold: true, color: color(theme.ink), valign: "top", fit: "shrink" });
          page.addText(item.body, { x, y: 4.5, w: w - 0.2, h: 1.9, fontFace: theme.pptxBody, fontSize: 12, color: color(theme.muted), valign: "top", fit: "shrink" });
        });
        break;
      }
      case "stats": {
        heading(slide.title);
        const rows = (slide.items.length ? slide.items : slide.bullets.map((title) => ({ title, body: "" }))).slice(0, 4);
        const n = Math.max(rows.length, 1);
        const w = (11.7 - (n - 1) * 0.3) / n;
        rows.forEach((item, i) => {
          const x = 0.8 + i * (w + 0.3);
          page.addShape(pptx.ShapeType.roundRect, { x, y: 2.3, w, h: 3.2, fill: { color: color(theme.surface) }, line: { color: color(theme.muted), width: 0.5, transparency: 75 }, rectRadius: 0.12 });
          page.addText(item.title, { x: x + 0.3, y: 2.7, w: w - 0.6, h: 1.3, fontFace: theme.pptxDisplay, fontSize: 40, bold: true, color: color(theme.accent), valign: "middle", fit: "shrink" });
          page.addText(item.body, { x: x + 0.3, y: 4.1, w: w - 0.6, h: 1.1, fontFace: theme.pptxBody, fontSize: 13, color: color(theme.muted), valign: "top", fit: "shrink" });
        });
        break;
      }
      default:
        heading(slide.title);
        bullets(slide.bullets, 0.8, 1.9, slide.visual.kind !== "none" ? 7.6 : 11.7, 4.9);
        if (slide.visual.kind !== "none") page.addShape(pptx.ShapeType.roundRect, { x: 9.0, y: 2.1, w: 3.6, h: 3.6, fill: { color: color(theme.surface) }, line: { color: color(theme.surface) }, rectRadius: 0.2 });
    }

    if (slide.layout !== "title") {
      page.addText(deck.title, { x: 0.8, y: 7.0, w: 9, h: 0.3, fontFace: theme.pptxBody, fontSize: 9, color: color(theme.muted) });
      page.addText(`${index + 1} / ${total}`, { x: 11.7, y: 7.0, w: 0.9, h: 0.3, fontFace: theme.pptxBody, fontSize: 9, color: color(theme.muted), align: "right" });
    }
    const notes = [slide.notes, slide.review.flag ? `NEEDS REVIEW: ${slide.review.reason}` : ""].filter(Boolean).join("\n\n");
    if (notes) page.addNotes(notes);
  });

  return (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
}

export async function createPresentationFiles(
  deck: Deck,
  options: { formats?: readonly string[] | null; direction?: PresentationDirection; citations?: CitationMap; motion?: Motion | null } = {}
): Promise<PresentationFile[]> {
  const base = safeFileBase(deck.title);
  const files: PresentationFile[] = [];
  for (const format of normalizePresentationFormats(options.formats)) {
    let buffer: Buffer;
    if (format === "pptx") buffer = await exportPptx(deck, options.direction);
    else if (format === "html") buffer = Buffer.from(renderDeckDocument(deck, options.direction, { motion: options.motion }), "utf8");
    else buffer = Buffer.from(exportMarkdown(deck, options.citations), "utf8");
    const meta = FORMAT_META[format];
    files.push({ format, label: meta.label, fileName: `${base}.${meta.ext}`, mimeType: meta.mime, base64: buffer.toString("base64"), sizeBytes: buffer.length });
  }
  return files;
}
