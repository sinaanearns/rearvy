import { createServerLogger } from "@/lib/server-logger";
import type { VisualLayoutAnalysis } from "./types";

const log = createServerLogger("VisionBridge");

/**
 * Formats structured visual analysis into a markdown section
 * for injection into text-only model prompts.
 */
export function formatVisualContextBlock(analysis: VisualLayoutAnalysis): string {
  const parts: string[] = ["<visual_context>", "[VISUAL UI & DESIGN EXTRACTION]"];

  if (analysis.summary) {
    parts.push(`- Overview: ${analysis.summary}`);
  }

  if (analysis.layoutType) {
    parts.push(`- Layout Architecture: ${analysis.layoutType}`);
  }

  if (analysis.components && analysis.components.length > 0) {
    parts.push(`- Key UI Components:\n  * ${analysis.components.join("\n  * ")}`);
  }

  if (analysis.colorPalette) {
    const { primary, background, text, accents } = analysis.colorPalette;
    const colorItems: string[] = [];
    if (primary) colorItems.push(`Primary: ${primary}`);
    if (background) colorItems.push(`Background: ${background}`);
    if (text) colorItems.push(`Text: ${text}`);
    if (accents && accents.length > 0) colorItems.push(`Accents: ${accents.join(", ")}`);
    if (colorItems.length > 0) {
      parts.push(`- Visual Styling & Colors:\n  * ${colorItems.join("\n  * ")}`);
    }
  }

  if (analysis.visibleText && analysis.visibleText.length > 0) {
    parts.push(`- Visible Text & Headings:\n  * "${analysis.visibleText.join('", "')}"`);
  }

  if (analysis.extractedCodeHints && analysis.extractedCodeHints.length > 0) {
    parts.push(`- Implementation Guidance:\n  * ${analysis.extractedCodeHints.join("\n  * ")}`);
  }

  parts.push("</visual_context>");
  return parts.join("\n");
}

/**
 * Builds a heuristic visual bridge prompt addition when direct vision inference
 * has already extracted text or when synthesizing visual elements.
 */
export function buildSyntheticVisualContext(params: {
  userPrompt?: string;
  imageCount: number;
  extractedText?: string;
}): string {
  const isCoding = /\b(code|build|create|component|react|tailwind|css|html|ui|page)\b/i.test(
    params.userPrompt || ""
  );

  const analysis: VisualLayoutAnalysis = {
    layoutType: isCoding ? "component" : "general",
    summary: `User provided ${params.imageCount} reference image(s) for this request.`,
    extractedCodeHints: isCoding
      ? [
          "Preserve the visual structure, spacing, and hierarchy depicted in the user's reference.",
          "Use clean Tailwind CSS or Vanilla CSS variables consistent with the design tokens.",
          "Ensure full accessibility and responsive layout.",
        ]
      : undefined,
    visibleText: params.extractedText ? [params.extractedText] : undefined,
  };

  return formatVisualContextBlock(analysis);
}
