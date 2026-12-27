import type { DocumentOcrAnalysis } from "./types";

/**
 * Formats OCR / document table extraction into a markdown section
 * for injection into reasoning and text models.
 */
export function formatDocumentOcrBlock(analysis: DocumentOcrAnalysis): string {
  const parts: string[] = ["<document_ocr>", "[DOCUMENT & DATA EXTRACTION]"];

  if (analysis.documentType) {
    parts.push(`- Document Type: ${analysis.documentType}`);
  }

  if (analysis.keyValues && Object.keys(analysis.keyValues).length > 0) {
    parts.push("- Extracted Fields:");
    for (const [key, value] of Object.entries(analysis.keyValues)) {
      parts.push(`  * ${key}: ${value}`);
    }
  }

  if (analysis.tables && analysis.tables.length > 0) {
    for (const table of analysis.tables) {
      if (table.title) {
        parts.push(`\n### ${table.title}`);
      }
      if (table.headers.length > 0) {
        parts.push(`| ${table.headers.join(" | ")} |`);
        parts.push(`| ${table.headers.map(() => "---").join(" | ")} |`);
        for (const row of table.rows) {
          parts.push(`| ${row.join(" | ")} |`);
        }
      }
    }
  }

  if (analysis.rawText && analysis.rawText.trim()) {
    parts.push(`\n- Raw Content:\n${analysis.rawText.trim()}`);
  }

  parts.push("</document_ocr>");
  return parts.join("\n");
}
