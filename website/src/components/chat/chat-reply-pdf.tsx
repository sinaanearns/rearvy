"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Download, FileText, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { createReplyPdf } from "@/lib/chat/reply-pdf";
import { shouldPreviewReplyPdf } from "@/lib/chat/reply-pdf-intent";

type ReplyPdf = Awaited<ReturnType<typeof createReplyPdf>>;

export function ChatReplyPdf({ text, requestText }: { text: string; requestText: string }) {
  if (!shouldPreviewReplyPdf(requestText, text)) return null;
  return <PdfControls text={text} />;
}

type DownloadCheck = () => Promise<boolean>;

export function PdfControls({ text, authorize }: { text: string; authorize?: DownloadCheck }) {
  const [open, setOpen] = useState(true);
  if (!open) return (
    <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
      <FileText aria-hidden /> Preview PDF
    </Button>
  );
  return <ReplyPreview key={text} text={text} authorize={authorize} close={() => setOpen(false)} />;
}

function ReplyPreview({ text, close, authorize }: { text: string; close: () => void; authorize?: DownloadCheck }) {
  const [file, setFile] = useState<{ pdf: ReplyPdf; url: string }>();
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState(0);
  const container = useRef<HTMLElement>(null);

  useEffect(() => {
    let disposed = false;
    let url: string | undefined;
    async function prepare() {
      const { createReplyPdf } = await import("@/lib/chat/reply-pdf");
      if (disposed) return;
      const pdf = await createReplyPdf(text);
      if (disposed) return;
      url = URL.createObjectURL(pdf.blob);
      setFile({ pdf, url });
    }
    const load = () => void prepare().catch(() => { if (!disposed) setFailed(true); });
    // Opening a long conversation should only generate PDFs near the viewport.
    const observer = typeof IntersectionObserver === "undefined" ? null :
      new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          observer?.disconnect();
          load();
        }
      }, { rootMargin: "200px" });
    if (observer && container.current) observer.observe(container.current);
    else load();
    return () => {
      observer?.disconnect();
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [text]);

  const pdf = file?.pdf;
  return (
    <section ref={container} aria-label="PDF preview" className="mt-2 overflow-hidden rounded-lg border bg-muted/30">
      <div className="flex flex-wrap items-center gap-1 p-1">
        {file && authorize ? (
          <Button type="button" size="sm" variant="ghost" onClick={async () => {
            if (!await authorize()) return;
            const anchor = document.createElement("a");
            anchor.href = file.url;
            anchor.download = file.pdf.filename;
            anchor.click();
          }}>
            <Download aria-hidden /> Download PDF
          </Button>
        ) : file ? (
          <Button asChild size="sm" variant="ghost">
            <a href={file.url} download={file.pdf.filename}>
              <Download aria-hidden /> Download PDF
            </a>
          </Button>
        ) : (
          <span role="status" className="px-2 text-sm">
            {failed ? "Couldn’t create the PDF. Close and retry." : "Preparing PDF…"}
          </span>
        )}
        {pdf && pdf.pages.length > 1 && (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous page"
              disabled={page === 0} onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
            <span className="text-xs tabular-nums" aria-live="polite">{page + 1} / {pdf.pages.length}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Next page"
              disabled={page === pdf.pages.length - 1} onClick={() => setPage(page + 1)}><ChevronRight /></Button>
          </div>
        )}
        <Button type="button" variant="ghost" size="icon-sm" className="ml-auto"
          aria-label="Close PDF preview" onClick={close}><X /></Button>
      </div>
      {pdf && (
        <div key={page} tabIndex={0} className="max-h-[45vh] overflow-auto">
          <svg role="img" aria-label={`PDF page ${page + 1} of ${pdf.pages.length}`}
            className="block w-full min-w-[32rem] bg-white" viewBox={`0 0 ${pdf.width} ${pdf.height}`}
            fontFamily={pdf.formal ? "Times New Roman, serif" : "Arial, sans-serif"} fontSize={pdf.size} fill="#202020" xmlSpace="preserve">
            {pdf.pages[page].map((row, index) => row.image ? (
              <image key={index} href={row.image} x={row.x ?? pdf.margin} y={row.baseline - (row.size ?? pdf.size)}
                width={row.imageWidth ?? pdf.width - 2 * pdf.margin} height={row.imageHeight ?? pdf.leading} />
            ) : (
              <text key={index} x={row.x ?? pdf.margin} y={row.baseline} fontSize={row.size} fontWeight={row.style === "bold" ? "bold" : undefined} fontStyle={row.style === "italic" ? "italic" : undefined}>{row.text}</text>
            ))}
          </svg>
        </div>
      )}
    </section>
  );
}
