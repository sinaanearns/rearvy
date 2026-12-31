import { PDFDocument, StandardFonts } from "pdf-lib";
import { wrapPdfLine, type PdfRow } from "./reply-pdf";

const width = 595.32, height = 841.92, margin = 72, size = 12, leading = 15;
const right = width - margin;
const bottom = height - 65;
type Style = NonNullable<PdfRow["style"]>;
type Section = { title: string; group: string; lines: string[]; page: number };

function parse(text: string) {
  const [first, ...lines] = text.replace(/\r\n?/g, "\n").split("\n");
  const title = first.replace(/^#\s+/, "").trim();
  const intro: string[] = [];
  const sections: Section[] = [];
  let group = "";
  // A level-two heading with level-three children groups those chapters.
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    if (!heading) { (sections.at(-1)?.lines ?? intro).push(line); continue; }
    if (heading[1] === "##") {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (/^###\s/.test(lines[next] ?? "")) { group = heading[2]; continue; }
      group = "";
    }
    sections.push({title: heading[2], group, lines: [], page: 0});
  }
  return {title, intro, sections};
}

export async function createFormalPdf(text: string) {
  const { title, intro, sections } = parse(text);
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  const fonts = {
    normal: await pdf.embedFont(StandardFonts.TimesRoman),
    bold: await pdf.embedFont(StandardFonts.TimesRomanBold),
    italic: await pdf.embedFont(StandardFonts.TimesRomanItalic),
  };
  const supported = new Set(fonts.normal.getCharacterSet());
  let context: CanvasRenderingContext2D | null = null;
  function metrics(value: string, style: Style, points: number) {
    if (Array.from(value).every(c => supported.has(c.codePointAt(0)!))) {
      return {measure: (s: string) => fonts[style].widthOfTextAtSize(s, points), raster: false};
    }
    if (!context) context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("Text rendering unavailable");
    context.font = style + " " + points + "px 'Times New Roman', serif";
    return {measure: (s: string) => context!.measureText(s).width, raster: true};
  }
  const pages: PdfRow[][] = [[]];
  let rows = pages[0], y = margin + size;
  function nextPage() { rows = []; pages.push(rows); y = margin + size; }
  function room(space: number) { if (y + space > bottom) nextPage(); }
  function write(value: string, style: Style = "normal", x = margin, limit = right - x, points = size) {
    const {measure} = metrics(value, style, points);
    for (const line of wrapPdfLine(value, measure, limit)) {
      room(leading);
      rows.push({text: line, x, baseline: y, size: points, style});
      y += leading;
    }
  }
  function label(value: string, x: number, baseline: number, style: Style = "italic") {
    rows.push({text: value, x: x - metrics(value, style, size).measure(value), baseline, style, size});
  }
  function body(line: string) {
    if (!line.trim()) { y += 6; return; }
    const heading = /^(?:####\s+(.+)|\*\*(.+)\*\*)$/.exec(line);
    if (heading) { room(leading * 2); write(heading[1] ?? heading[2], "bold"); return; }
    write(line);
  }
  write(title, "bold", margin, right - margin, 14);
  y += 5;
  for (const line of intro) {
    const field = /^\*\*([^*]+?):?\*\*\s*:?\s+(.+)$/.exec(line);
    if (field) {
      // Keep short label/value pairs aligned. Long fields flow normally.
      if (metrics(field[1], "bold", size).measure(field[1]) <= 123 &&
          metrics(field[2], "normal", size).measure(field[2]) <= right - margin - 133) {
        room(leading); rows.push({text: field[1], style:"bold", x:margin, baseline:y, size});
        write(field[2], "normal", margin + 133); y += 6;
      } else { write(field[1], "bold"); write(field[2]); }
    } else if (line.startsWith("> ")) write(line.slice(2), "italic");
    else body(line);
  }
  const headingParts = (value: string) => {
    const match = /^(.*?)\s+\|\s+(\d+(?:\.\d+)?\s+(?:marks?|points?))$/i.exec(value);
    return {heading: match?.[1] ?? value, marks: match?.[2]};
  };
  const refs: {row: PdfRow; section: Section}[] = [];
  let previous: string | undefined;
  for (const section of sections) {
    if (previous !== section.group) {
      y += 14; room(leading * 3); write(section.group || "Contents", "bold"); y += 5;
      previous = section.group;
    }
    room(leading);
    const ref: PdfRow = {text:"", x:right, baseline:y, style:"italic", size};
    rows.push(ref); refs.push({row:ref, section});
    write(headingParts(section.title).heading, "normal", margin, right - margin - 70); y += 6;
  }
  const coverCount = pages.length;
  for (const section of sections) {
    nextPage(); section.page = pages.length;
    const {heading, marks} = headingParts(section.title);
    if (marks) label(marks, right, y);
    if (section.group) { write(section.group, "bold", margin, right - margin - (marks ? 80 : 0)); y += 4; }
    write(heading, "bold", margin, right - margin - (!section.group && marks ? 80 : 0)); y += 6;
    for (const line of section.lines) body(line);
  }
  for (const {row, section} of refs) {
    row.text = "Page " + section.page;
    row.x = right - metrics(row.text,"italic",size).measure(row.text);
  }
  for (let i = 0; i < pages.length; i++) {
    rows = pages[i];
    if (i >= coverCount) {
      const footer = wrapPdfLine(title, metrics(title, "italic", size).measure, right - margin - 115)[0];
      rows.push({text:footer, x:margin, baseline:height-36, size, style:"italic"});
      label("Page " + (i + 1) + " of " + pages.length, right, height - 36);
    }
    const page = pdf.addPage([width, height]);
    for (const row of rows) {
      const points = row.size ?? size, style = row.style ?? "normal", x = row.x ?? margin;
      const {raster, measure} = metrics(row.text, style, points);
      if (!raster) {
        page.drawText(row.text, {font: fonts[style], size:points, x, y:height - row.baseline});
        continue;
      }
      const ctx = context!;
      const font = ctx.font;
      const imageWidth = Math.max(1, Math.ceil(measure(row.text)) + 1), imageHeight = points + 5;
      ctx.canvas.width = imageWidth * 3; ctx.canvas.height = imageHeight * 3;
      ctx.scale(3,3); ctx.font = font; ctx.fillText(row.text,0,points);
      row.image = ctx.canvas.toDataURL("image/png"); row.imageWidth = imageWidth; row.imageHeight = imageHeight;
      page.drawImage(await pdf.embedPng(row.image), {x,y:height-row.baseline+points-imageHeight,width:imageWidth,height:imageHeight});
    }
  }
  const blob = new Blob([new Uint8Array(await pdf.save())], {type:"application/pdf"});
  const filename = (title.replace(/[<>:"/\\|?*\u0000-\u001f]/g," ").trim().slice(0,90) || "Rearvy document") + ".pdf";
  return {blob, pages, width, height, size, margin, leading, formal:true, filename};
}
