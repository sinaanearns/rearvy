"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Star, TriangleAlert, Info } from "lucide-react";
import { toast } from "sonner";

import { getIdToken } from "@/lib/firebase/auth";
import type { SharedPageBlock, SharedPageContent } from "@/lib/shared-pages/shared-page-model";
import { cn } from "@/lib/utils";

type Loaded = {
  page: SharedPageContent;
  createdAt: string;
  isOwner: boolean;
  shared: boolean;
  sharedUntil: string | null;
};

/** Every string below is rendered as text by React, so nothing in a page can run or inject markup. */
function Block({ block }: { block: SharedPageBlock }) {
  switch (block.type) {
    case "heading":
      return <h2 className="pt-2 text-lg font-semibold">{block.text}</h2>;
    case "text":
      return (
        <div className="space-y-2 text-sm leading-6">
          {block.text.split(/\n{2,}/).map((paragraph, index) => (
            <p key={index} className="whitespace-pre-wrap">{paragraph}</p>
          ))}
        </div>
      );
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List className={cn("space-y-1 pl-5 text-sm leading-6", block.ordered ? "list-decimal" : "list-disc")}>
          {block.items.map((item, index) => <li key={index}>{item}</li>)}
        </List>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border border-border/70">
          <table className="w-full text-left text-sm">
            <thead className="bg-accent/40 text-xs uppercase tracking-wide text-muted-foreground">
              <tr>{block.columns.map((column, index) => <th key={index} className="px-3 py-2 font-medium">{column}</th>)}</tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-t border-border/70">
                  {block.columns.map((_, cellIndex) => <td key={cellIndex} className="px-3 py-2 align-top">{row[cellIndex] ?? ""}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "callout": {
      const Icon = block.tone === "warning" ? TriangleAlert : Info;
      return (
        <div role="note" className="flex gap-2 rounded-lg border border-border/70 bg-accent/30 p-3 text-sm leading-6">
          <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>{block.text}</p>
        </div>
      );
    }
    case "links":
      return (
        <ul className="space-y-1 text-sm">
          {block.items.map((item, index) => (
            <li key={index}>
              <a href={item.url} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2 hover:text-foreground">
                {item.label}
              </a>
            </li>
          ))}
        </ul>
      );
    case "comparison":
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          {block.options.map((option, index) => (
            <article
              key={index}
              className={cn("min-w-0 space-y-3 rounded-xl border p-4", option.recommended ? "border-foreground/60" : "border-border/70")}
            >
              <header className="space-y-1">
                <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                  {option.name}
                  {option.recommended ? (
                    <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[11px] font-medium">
                      <Star className="size-3" aria-hidden /> Recommended
                    </span>
                  ) : null}
                </h3>
                {option.summary ? <p className="text-sm text-muted-foreground">{option.summary}</p> : null}
              </header>
              {option.facts.length > 0 ? (
                <dl className="space-y-1 text-sm">
                  {option.facts.map((fact, factIndex) => (
                    <div key={factIndex} className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">{fact.label}</dt>
                      <dd className="text-right font-medium">{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {option.pros.length > 0 ? (
                <ul className="space-y-1 text-sm">
                  {option.pros.map((pro, proIndex) => (
                    <li key={proIndex} className="flex gap-2"><Check className="mt-0.5 size-4 shrink-0" aria-hidden />{pro}</li>
                  ))}
                </ul>
              ) : null}
              {option.cons.length > 0 ? (
                <ul className="space-y-1 text-sm text-muted-foreground">
                  {option.cons.map((con, conIndex) => (
                    <li key={conIndex} className="flex gap-2"><span aria-hidden className="w-4 shrink-0 text-center">–</span>{con}</li>
                  ))}
                </ul>
              ) : null}
              {option.url ? (
                <a href={option.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-block text-sm underline underline-offset-2">
                  Visit
                </a>
              ) : null}
            </article>
          ))}
        </div>
      );
  }
}

/**
 * A page a worker built. Opens for anyone while the owner's share link is on,
 * and for the owner always. A page nobody may see is reported as not found.
 */
export function SharedPageView({ token }: { token: string }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const open = async (idToken: string | null) => {
      const response = await fetch(`/api/shared-pages/${encodeURIComponent(token)}`, {
        cache: "no-store",
        headers: idToken ? { Authorization: `Bearer ${idToken}` } : undefined,
      });
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      return { status: response.status, payload };
    };
    let shown = false;
    try {
      // A visitor must never wait on sign-in machinery, so the page is requested as a visitor
      // first. If the owner is signed in, the page is asked for again as them, which is the
      // only way a private page (or the sharing controls) is ever shown.
      const visitor = await open(null);
      if (visitor.status === 200) {
        shown = true;
        setLoaded(visitor.payload as unknown as Loaded);
        setError(null);
      }
      const idToken = await Promise.race([
        getIdToken().catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_000)),
      ]);
      if (idToken) {
        const owner = await open(idToken);
        if (owner.status === 200) {
          shown = true;
          setLoaded(owner.payload as unknown as Loaded);
          setError(null);
          return;
        }
      }
      if (!shown) {
        setError(visitor.status === 404 ? "This page is not available. It may be private, expired or removed." : "Could not open this page.");
      }
    } catch {
      if (!shown) setError("Could not open this page.");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function setSharing(visibility: "link" | "private") {
    setBusy(true);
    try {
      const idToken = await getIdToken();
      if (!idToken) throw new Error("Sign in to change sharing.");
      const response = await fetch(`/api/shared-pages/${encodeURIComponent(token)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ visibility }),
      });
      const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "Could not change sharing.");
      if (visibility === "link") {
        try {
          await navigator.clipboard.writeText(window.location.href);
          toast.success("Sharing is on. The link was copied.");
        } catch {
          toast.success("Sharing is on. Copy the link from the address bar.");
        }
      } else {
        toast.success("Sharing is off. Only you can open this page.");
      }
      await load();
    } catch (shareError) {
      toast.error(shareError instanceof Error ? shareError.message : "Could not change sharing.");
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16">
        <p role="alert" className="text-sm text-muted-foreground">{error}</p>
      </div>
    );
  }
  if (!loaded) {
    return (
      <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-16 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
      </div>
    );
  }

  const { page } = loaded;
  return (
    <article className="mx-auto max-w-3xl space-y-5 px-4 py-10 animate-in fade-in duration-500">
      {loaded.isOwner ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/70 bg-accent/30 px-3 py-2 text-xs">
          <p className="text-muted-foreground">
            {loaded.shared
              ? `Anyone with this link can view it until ${new Date(loaded.sharedUntil ?? "").toLocaleDateString(undefined, { dateStyle: "medium" })}.`
              : "Only you can see this page."}
          </p>
          <div className="flex gap-1.5">
            {loaded.shared ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void setSharing("private")}
                className="rounded-lg border border-border/70 px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-50"
              >
                Stop sharing
              </button>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => void setSharing("link")}
              className="rounded-lg border border-border/70 px-3 py-1.5 font-medium hover:bg-accent disabled:opacity-50"
            >
              {loaded.shared ? "Renew for 30 days" : "Share with a link"}
            </button>
          </div>
        </div>
      ) : null}
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold">{page.title}</h1>
        {page.summary ? <p className="text-sm text-muted-foreground">{page.summary}</p> : null}
        <p className="text-xs text-muted-foreground">
          Made by a Rearvy worker on {new Date(loaded.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}. Check important details before relying on them.
        </p>
      </header>
      <div className="space-y-4">
        {page.blocks.map((block, index) => <Block key={index} block={block} />)}
      </div>
    </article>
  );
}
