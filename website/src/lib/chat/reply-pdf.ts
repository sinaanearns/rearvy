import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const width = 595;
const height = 842;
const margin = 44;
const size = 12;
const leading = 18;
const available = width - 2 * margin;
const perPage = Math.floor((height - 2 * margin) / leading);

export function wrapPdfLine(text: string, measure: (value: string) => number, limit = available) {
  const lines: string[] = [];
  let line = "";
  for (const word of text.match(/\s+|\S+/gu) ?? []) {
    if (measure(line + word) <= limit) {
      line += word;
      continue;
    }
    if (line) lines.push(line.trimEnd());
    line = word.trimStart();
    if (measure(line) <= limit) continue;
    const segments = new Intl.Segmenter().segment(line);
    line = "";
    for (const { segment } of segments) {
      if (line && measure(line + segment) > limit) {
        lines.push(line);
        line = "";
      }
      line += segment;
    }
  }
  lines.push(line.trimEnd());
  return lines;
}

export type PdfRow = { text: string; baseline: number; image?: string; x?: number; size?: number; style?: "normal" | "bold" | "italic"; imageWidth?: number; imageHeight?: number };

/** A single page layout drives both the inline viewer and the downloaded file. */
export async function createReplyPdf(text: string) {
  if (/^# [^\n]+/u.test(text.trimStart())) {
    const { createFormalPdf } = await import("./formal-pdf");
    return createFormalPdf(text.trim());
  }
  const pdf = await PDFDocument.create();
  pdf.setTitle("Rearvy chat reply");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const supported = new Set(font.getCharacterSet());
  const lines: { text: string; raster: boolean }[] = [];
  let context: CanvasRenderingContext2D | null = null;
  for (const paragraph of text.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n")) {
    // Preserve scripts and emoji missing from the standard PDF font. Only these
    // paragraphs use the system font, leaving ordinary PDF text selectable.
    const raster = Array.from(paragraph).some(char => !supported.has(char.codePointAt(0)!));
    if (raster && !context) {
      const canvas = document.createElement("canvas");
      canvas.width = available * 3;
      canvas.height = leading * 3;
      context = canvas.getContext("2d");
      if (!context) throw new Error("Text rendering unavailable");
      context.scale(3, 3);
      context.font = size + "px Arial, sans-serif";
    }
    const measure = raster
      ? (value: string) => context!.measureText(value).width
      : (value: string) => font.widthOfTextAtSize(value, size);
    for (const value of wrapPdfLine(paragraph, measure)) lines.push({ text: value, raster });
  }

  const pages: PdfRow[][] = [];
  for (let start = 0; start < lines.length; start += perPage) {
    const page = pdf.addPage([width, height]);
    const rows = [];
    for (const [i, line] of lines.slice(start, start + perPage).entries()) {
      const baseline = margin + size + leading * i;
      if (!line.text) continue;
      if (line.raster && context) {
        context.clearRect(0, 0, available, leading);
        context.fillStyle = "#202020";
        context.fillText(line.text, 0, size, available);
        const image = context.canvas.toDataURL("image/png");
        page.drawImage(await pdf.embedPng(image), {
          x: margin, y: height - baseline + size - leading, width: available, height: leading,
        });
        rows.push({ text: line.text, baseline, image });
      } else {
        page.drawText(line.text, { x: margin, y: height - baseline, font, size, color: rgb(.125, .125, .125) });
        rows.push({ text: line.text, baseline });
      }
    }
    pages.push(rows);
  }
  const blob = new Blob([new Uint8Array(await pdf.save())], { type: "application/pdf" });
  return { blob, pages, width, height, margin, size, leading, formal: false, filename: "Rearvy-reply.pdf" };
}
