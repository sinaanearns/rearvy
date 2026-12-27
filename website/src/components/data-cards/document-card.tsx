"use client";

import { AlertCircle, Download, ExternalLink, FileText, ShieldCheck, TriangleAlert } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  type GeneratedDocumentContentIntegrity,
  type GeneratedDocumentFile,
  type GeneratedDocumentFormat,
} from "@/lib/ai/document-generation";
import { DataCardFrame, DataCardMessage } from "./data-card-frame";

type DocumentCardData = {
  ok: boolean;
  title?: string;
  summary?: string;
  markdown?: string;
  files?: GeneratedDocumentFile[];
  contentIntegrity?: GeneratedDocumentContentIntegrity;
  message?: string;
};

type DocumentCardProps = {
  data: Record<string, unknown>;
};

const VIEWABLE_FORMATS = new Set<GeneratedDocumentFormat>([
  "pdf",
  "markdown",
  "txt",
  "html",
]);

function readString(value: unknown) {
  return typeof value === "string" ? value : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isGeneratedDocumentFormat(value: unknown): value is GeneratedDocumentFormat {
  return (
    value === "pdf" ||
    value === "docx" ||
    value === "markdown" ||
    value === "txt" ||
    value === "html"
  );
}

function isGeneratedDocumentFile(value: unknown): value is GeneratedDocumentFile {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isGeneratedDocumentFormat(value.format) &&
    typeof value.label === "string" &&
    typeof value.fileName === "string" &&
    typeof value.mimeType === "string" &&
    typeof value.base64 === "string" &&
    typeof value.sizeBytes === "number"
  );
}

function isGeneratedDocumentContentIntegrity(
  value: unknown
): value is GeneratedDocumentContentIntegrity {
  if (!isRecord(value)) {
    return false;
  }

  return (
    value.mode === "draft_from_brief" &&
    typeof value.reviewRequired === "boolean" &&
    typeof value.placeholderCount === "number" &&
    typeof value.assumptionsDetected === "boolean" &&
    Array.isArray(value.notes) &&
    value.notes.every((note) => typeof note === "string")
  );
}

function parseDocumentCardData(data: Record<string, unknown>): DocumentCardData {
  return {
    ok: data.ok === true,
    title: readString(data.title),
    summary: readString(data.summary),
    markdown: readString(data.markdown),
    message: readString(data.message),
    contentIntegrity: isGeneratedDocumentContentIntegrity(data.contentIntegrity)
      ? data.contentIntegrity
      : undefined,
    files: Array.isArray(data.files)
      ? data.files.filter(isGeneratedDocumentFile)
      : [],
  };
}

function formatBytes(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return "0 B";
  }

  if (value < 1024) {
    return `${value} B`;
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }

  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function base64ToBlob(file: GeneratedDocumentFile) {
  const binary = window.atob(file.base64);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return new Blob([bytes], { type: file.mimeType });
}

function showFileActionError(action: "download" | "open", fileName: string) {
  toast.error(`Could not ${action} ${fileName}. Please try generating it again.`);
}

function downloadGeneratedFile(file: GeneratedDocumentFile) {
  try {
    const url = URL.createObjectURL(base64ToBlob(file));
    const link = document.createElement("a");

    link.href = url;
    link.download = file.fileName;
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    showFileActionError("download", file.fileName);
  }
}

/**
 * Opens the file in a new tab through a real anchor click. `window.open` with
 * `noopener` always returns null, so its result cannot tell a blocked pop-up
 * from a successful open; reading it showed an error for every click even when
 * the tab opened. The click is a user gesture, so pop-up blockers allow it.
 * The object URL outlives the viewer's first load so zoom and reload still work.
 */
function openGeneratedFile(file: GeneratedDocumentFile) {
  try {
    const url = URL.createObjectURL(base64ToBlob(file));
    const link = document.createElement("a");

    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 120_000);
  } catch {
    showFileActionError("open", file.fileName);
  }
}

const SUMMARY_LABELS = ["Audience", "Tone", "Prepared for", "Author", "Date", "Period"];
const SUMMARY_LABEL_PATTERN = new RegExp(
  `(?:^|\\s)\\**(${SUMMARY_LABELS.join("|")})\\**\\s*:\\**\\s*`,
  "gi"
);

type PreviewParts = {
  details: { label: string; value: string }[];
  prose: string;
};

/**
 * The preview is built from the document's first lines, which are often
 * "Audience: ... Tone: ..." metadata. Shown as one paragraph they read as a
 * run-on sentence, so split them into labelled rows and keep any real prose.
 */
function splitPreview(text: string): PreviewParts {
  const matches = [...text.matchAll(SUMMARY_LABEL_PATTERN)];
  if (matches.length === 0) {
    return { details: [], prose: text };
  }

  const details = matches.map((match, index) => {
    const start = (match.index ?? 0) + match[0].length;
    const end = matches[index + 1]?.index ?? text.length;
    return { label: match[1], value: text.slice(start, end).trim() };
  });
  const prose = text.slice(0, matches[0].index ?? 0).trim();

  return { details: details.filter((detail) => detail.value), prose };
}

function previewFromMarkdown(markdown: string) {
  return markdown
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .slice(0, 3)
    .join(" ");
}

export function DocumentCard({ data }: DocumentCardProps) {
  const parsed = parseDocumentCardData(data);

  if (!parsed.ok) {
    return (
      <DataCardMessage
        icon={AlertCircle}
        title="Document failed"
        tone="rose"
        message={parsed.message || "Document generation returned an error."}
      />
    );
  }

  const files = parsed.files || [];
  const title = parsed.title || "Generated document";
  const preview = splitPreview(
    parsed.summary || previewFromMarkdown(parsed.markdown || "")
  );
  const integrity = parsed.contentIntegrity;
  const placeholderCount = integrity?.placeholderCount ?? 0;

  return (
    <DataCardFrame
      icon={FileText}
      title={title}
      subtitle={`${files.length} file${files.length === 1 ? "" : "s"} ready`}
      tone="emerald"
      className="max-w-2xl animate-in fade-in zoom-in duration-300"
    >
      {preview.prose || preview.details.length > 0 ? (
        <div className="space-y-3 rounded-[8px] border border-border/70 bg-muted/30 p-3 dark:border-white/10 dark:bg-white/[0.04]">
          {preview.prose ? (
            <p className="text-sm leading-6 text-foreground/90">{preview.prose}</p>
          ) : null}
          {preview.details.length > 0 ? (
            <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
              {preview.details.map((detail) => (
                <div key={detail.label} className="contents">
                  <dt className="text-xs font-medium uppercase tracking-wide text-muted-foreground sm:pt-0.5">
                    {detail.label}
                  </dt>
                  <dd className="min-w-0 leading-6 text-foreground/90">{detail.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}

      {integrity ? (
        <div
          className={
            integrity.reviewRequired
              ? "flex items-start gap-3 rounded-[8px] border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-5 text-muted-foreground"
              : "flex items-start gap-3 rounded-[8px] border border-border/70 bg-background/80 p-3 text-xs leading-5 text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]"
          }
        >
          {integrity.reviewRequired ? (
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          ) : (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-200" aria-hidden="true" />
          )}
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium text-foreground">
                {integrity.reviewRequired
                  ? "Review before publishing"
                  : "Drafted from provided context"}
              </span>
              {placeholderCount > 0 ? (
                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-200">
                  {placeholderCount} placeholder{placeholderCount === 1 ? "" : "s"} to fill
                </span>
              ) : null}
            </div>
            <p>{integrity.notes.join(" ")}</p>
          </div>
        </div>
      ) : null}

      <div className="space-y-2">
        {files.length > 0 ? (
          files.map((file) => (
            <div
              key={`${file.format}-${file.fileName}`}
              className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-[8px] border border-border/70 bg-background/80 p-3 dark:border-white/10 dark:bg-white/[0.04]"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-emerald-500/10 text-emerald-600 dark:text-emerald-200">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-foreground" title={file.fileName}>
                    {file.fileName}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {file.label} · {formatBytes(file.sizeBytes)}
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {VIEWABLE_FORMATS.has(file.format) ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label={`Open ${file.fileName}`}
                    onClick={() => openGeneratedFile(file)}
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    Open
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={`Download ${file.fileName}`}
                  onClick={() => downloadGeneratedFile(file)}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  Download
                </Button>
              </div>
            </div>
          ))
        ) : (
          <div className="rounded-[8px] border border-dashed border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
            No files were returned.
          </div>
        )}
      </div>
    </DataCardFrame>
  );
}
