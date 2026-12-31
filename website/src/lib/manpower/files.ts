import ExcelJS from "exceljs";
import JSZip from "jszip";
import { parseCsv } from "../flows/nodes/data-convert";
import { createGeneratedDocumentFiles } from "../ai/document-generation";
import { need, record, StaffingError, type Grid, type Reply } from "./domain";

export const maxFile = 15 * 1024 * 1024;
export function roster(table: string[][], client: string) {
  const [head, ...lines] = table;
  need(
    head && lines.length > 0 && lines.length <= 400,
    "Import 1–400 rows per roster batch with a header.",
  );
  const headers = head.map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/^full name$/, "name"),
  );
  need(
    headers.includes("name") && new Set(headers).size === headers.length,
    "Provide a unique Name column and distinct column headers.",
  );
  return lines.map((line, i) => {
    const row = Object.fromEntries(
      headers.map((h, k) => [h, line[k]?.trim() || ""]),
    );
    const data = record.safeParse({
      kind: "candidate",
      name: row.name,
      client: row.client || client,
      skills: (row.skills || "")
        .split(/[,;|]/)
        .map((s) => s.trim())
        .filter(Boolean),
      experience: row.experience || undefined,
      contact: row.contact || row.email || row.phone || undefined,
      location: row.location || undefined,
      available: /^(yes|true|available)$/i.test(row.available)
        ? true
        : /^(no|false|unavailable)$/i.test(row.available)
          ? false
          : null,
    });
    need(
      data.success,
      `Check name, client and field lengths on row ${i + 2}. No rows were imported.`,
    );
    return data.data;
  });
}

async function office(bytes: Buffer) {
  // Validate the central directory before inflating any Office XML.
  const end = bytes.lastIndexOf(Buffer.from([80, 75, 5, 6]));
  need(end >= 0 && end + 22 <= bytes.length, "Invalid Office file.");
  let pos = bytes.readUInt32LE(end + 16),
    total = 0;
  const count = bytes.readUInt16LE(end + 10);
  need(count > 0 && count < 2000, "Unsupported Office archive.");
  for (let i = 0; i < count; i++) {
    need(
      pos + 46 <= end && bytes.readUInt32LE(pos) === 0x02014b50,
      "Invalid Office directory.",
    );
    total += bytes.readUInt32LE(pos + 24);
    need(total <= 48 * 1024 * 1024, "Uncompressed Office file exceeds 48 MB.");
    pos +=
      46 +
      bytes.readUInt16LE(pos + 28) +
      bytes.readUInt16LE(pos + 30) +
      bytes.readUInt16LE(pos + 32);
  }
  return JSZip.loadAsync(bytes);
}
async function ocr(bytes: Buffer, mimeType: string) {
  const { submitNvidiaOcr, hasNvidiaOcrConfig } = await import(
    "../ai/nvidia-ocr"
  );
  need(
    hasNvidiaOcrConfig(),
    "OCR unavailable. Provide a searchable PDF or text file.",
  );
  return (
    await submitNvidiaOcr({ imageBase64: bytes.toString("base64"), mimeType })
  ).text;
}
async function pdfText(bytes: Buffer) {
  const { createCanvas } = await import("@napi-rs/canvas");
  const pdf = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdf.getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useSystemFonts: true,
    maxImageSize: 16000000,
  });
  try {
    const doc = await task.promise;
    need(
      doc.numPages <= 40,
      "Split this PDF into sections of 40 pages or fewer.",
    );
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      let text = content.items
        .map((i) => ("str" in i ? i.str + (i.hasEOL ? "\n" : " ") : ""))
        .join("")
        .trim();
      if (text.length < 8) {
        const original = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(2, 2000 / Math.max(original.width, original.height)),
        });
        const canvas = createCanvas(
          Math.ceil(viewport.width),
          Math.ceil(viewport.height),
        );
        await page.render({
          canvas: null,
          canvasContext: canvas.getContext(
            "2d",
          ) as unknown as CanvasRenderingContext2D,
          viewport,
        }).promise;
        text = await ocr(canvas.toBuffer("image/png"), "image/png");
      }
      pages.push(text);
      page.cleanup();
    }
    return pages.join("\n");
  } finally {
    await task.destroy();
  }
}
export async function readStaffingFile(
  name: string,
  bytes: Buffer,
  client: string,
) {
  need(
    bytes.length > 0 && bytes.length <= maxFile,
    "Choose a nonempty file up to 15 MB.",
  );
  const ext = name.split(".").pop()?.toLowerCase();
  let text = "";
  if (ext === "xlsx" || ext === "docx") {
    const zip = await office(bytes);
    if (ext === "xlsx") {
      need(!!zip.file("xl/workbook.xml"), "Invalid Excel workbook.");
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(new Uint8Array(bytes).buffer);
      const sheet = wb.worksheets[0];
      need(
        wb.worksheets.length === 1 &&
          sheet &&
          sheet.rowCount <= 401 &&
          sheet.columnCount <= 100,
        "Upload one worksheet with up to 400 data rows and 100 columns.",
      );
      const table: string[][] = [];
      sheet.eachRow((row) =>
        table.push(
          Array.from(
            { length: sheet.columnCount },
            (_, i) => row.getCell(i + 1).text,
          ),
        ),
      );
      return { records: roster(table, client) };
    }
    const xml = await zip.file("word/document.xml")?.async("string");
    need(xml, "Invalid Word document.");
    text = xml
      .replace(/<\/w:p>/g, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">");
  } else if (ext === "pdf" && bytes.subarray(0, 5).toString() === "%PDF-")
    text = await pdfText(bytes);
  else if (ext === "png" && bytes.readUInt32BE(0) === 0x89504e47)
    text = await ocr(bytes, "image/png");
  else if (
    (ext === "jpg" || ext === "jpeg") &&
    bytes.readUInt16BE(0) === 0xffd8
  )
    text = await ocr(bytes, "image/jpeg");
  else if (ext === "csv" || ext === "txt") {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    need(!text.includes("\0"), "Use a UTF-8 file.");
    if (ext === "csv")
      return { records: roster(parseCsv(text, ",", 401), client) };
  } else
    throw new StaffingError("Use PDF, DOCX, TXT, JPG, PNG, CSV or XLSX files.");
  need(
    text.trim() && text.length <= 60000,
    "Unreadable or oversized document. Split it into smaller sections.",
  );
  return { text };
}
export async function renderFile(reply: Reply, format: string, brand: string) {
  if (format === "pdf") {
    need(reply.pdf, "No PDF for this reply.");
    const [pdf] = await createGeneratedDocumentFiles({
      title: brand,
      markdown: "# " + brand + "\n\n" + reply.pdf.replace(/^# /, "## "),
      formats: ["pdf"],
    });
    return { bytes: Buffer.from(pdf.base64, "base64"), mime: pdf.mimeType };
  }
  const grid = reply.grid;
  need(
    grid?.length && ["xlsx", "csv"].includes(format),
    "No spreadsheet for this reply.",
  );
  const headers = Array.from(new Set(grid.flatMap((r) => Object.keys(r))));
  const wb = new ExcelJS.Workbook(),
    sheet = wb.addWorksheet("Rearvy");
  sheet.columns = headers.map((h) => ({
    header: h,
    width: Math.max(18, Math.min(54, h.length + 14)),
  }));
  sheet.getRow(1).font = { bold: true };
  for (const row of grid)
    sheet.addRow(
      headers.map((h) => {
        const v: Grid[string] = row[h] ?? "";
        return typeof v === "string" && /^\s*[=+@-]/.test(v) ? "'" + v : v;
      }),
    );
  const csv = format === "csv";
  return {
    bytes: Buffer.from(
      csv ? await wb.csv.writeBuffer() : await wb.xlsx.writeBuffer(),
    ),
    mime: csv
      ? "text/csv; charset=utf-8"
      : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
}
