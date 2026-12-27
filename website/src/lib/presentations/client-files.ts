import type { CitationMap } from "./export";
import type { Deck, PresentationDirection, PresentationFile, PresentationFormat } from "./types";

/** Browser-side helpers for the files the presentation tools return as base64. */

export function formatBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function base64ToBlob(file: PresentationFile) {
  const binary = window.atob(file.base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: file.mimeType });
}

/** Saves or opens a file through a real anchor click, which pop-up blockers allow. */
export function saveFile(file: PresentationFile, mode: "download" | "open"): boolean {
  try {
    const url = URL.createObjectURL(base64ToBlob(file));
    const link = document.createElement("a");
    link.href = url;
    link.rel = "noopener noreferrer";
    if (mode === "download") link.download = file.fileName;
    else link.target = "_blank";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), mode === "open" ? 120_000 : 1000);
    return true;
  } catch {
    return false;
  }
}

/** Re-renders an edited deck into one file through the export route. */
export async function exportEditedDeck(params: {
  token: string;
  deck: Deck;
  direction: PresentationDirection;
  format: PresentationFormat;
  citations: CitationMap;
  template?: string | null;
}): Promise<PresentationFile | null> {
  const response = await fetch("/api/presentations/export", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${params.token}` },
    body: JSON.stringify({ deck: params.deck, direction: params.direction, formats: [params.format], citations: params.citations, template: params.template ?? undefined }),
  });
  if (!response.ok) throw new Error("export failed");
  const body = (await response.json()) as { files?: PresentationFile[] };
  return body.files?.[0] ?? null;
}
