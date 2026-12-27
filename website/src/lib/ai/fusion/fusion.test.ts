import test from "node:test";
import assert from "node:assert/strict";

import {
  formatVisualContextBlock,
  buildSyntheticVisualContext,
} from "./vision-bridge";
import { formatDocumentOcrBlock } from "./ocr-bridge";

test("formatVisualContextBlock formats complete layout analysis into markdown context", () => {
  const output = formatVisualContextBlock({
    layoutType: "dashboard",
    summary: "Modern SaaS Analytics Dashboard with dark theme",
    components: ["Header with Search", "Metric Cards Grid", "Line Chart", "Sidebar Navigation"],
    colorPalette: {
      primary: "#6366f1",
      background: "#0f172a",
      text: "#f8fafc",
      accents: ["#22c55e", "#ef4444"],
    },
    visibleText: ["Total Revenue", "$128,430", "+14.2%"],
    extractedCodeHints: ["Use CSS Grid for 4-column cards", "Implement Tailwind dark: theme"],
  });

  assert.ok(output.includes("<visual_context>"));
  assert.ok(output.includes("Layout Architecture: dashboard"));
  assert.ok(output.includes("Modern SaaS Analytics Dashboard"));
  assert.ok(output.includes("Metric Cards Grid"));
  assert.ok(output.includes("Primary: #6366f1"));
  assert.ok(output.includes("Total Revenue"));
  assert.ok(output.includes("Use CSS Grid for 4-column cards"));
  assert.ok(output.includes("</visual_context>"));
});

test("buildSyntheticVisualContext generates coding hints for code requests with images", () => {
  const output = buildSyntheticVisualContext({
    userPrompt: "Build this React component with Tailwind",
    imageCount: 2,
  });

  assert.ok(output.includes("<visual_context>"));
  assert.ok(output.includes("component"));
  assert.ok(output.includes("2 reference image(s)"));
  assert.ok(output.includes("Tailwind CSS"));
  assert.ok(output.includes("</visual_context>"));
});

test("formatDocumentOcrBlock formats document tables and key-values into markdown context", () => {
  const output = formatDocumentOcrBlock({
    documentType: "invoice",
    keyValues: {
      "Invoice Number": "INV-2026-001",
      "Total Amount": "$1,450.00",
      "Due Date": "2026-09-15",
    },
    tables: [
      {
        title: "Line Items",
        headers: ["Description", "Qty", "Rate", "Amount"],
        rows: [
          ["Cloud Hosting", "1", "$450.00", "$450.00"],
          ["Custom Development", "10", "$100.00", "$1,000.00"],
        ],
      },
    ],
    rawText: "Thank you for your business. Payment terms: Net 30.",
  });

  assert.ok(output.includes("<document_ocr>"));
  assert.ok(output.includes("Invoice Number: INV-2026-001"));
  assert.ok(output.includes("| Description | Qty | Rate | Amount |"));
  assert.ok(output.includes("| Cloud Hosting | 1 | $450.00 | $450.00 |"));
  assert.ok(output.includes("Thank you for your business"));
  assert.ok(output.includes("</document_ocr>"));
});
