"use client";

import { chatApi } from "@/lib/chat/chat-api";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, History, Loader2, RefreshCw, Search } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { groupChatHistory, type HistoryChat } from "@/lib/chat/history-groups";
import { prefetchChat } from "@/lib/chat/chat-load-cache";
import { openMiniChat } from "@/lib/chat/mini-chat-store";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/i18n-provider";

function parseChats(payload: unknown): HistoryChat[] {
  const result = payload as { chats?: unknown; _fallback?: unknown } | null;
  if (result?._fallback === true || !Array.isArray(result?.chats)) {
    throw new Error("Could not load chats.");
  }
  return result.chats
    .filter((value): value is Record<string, unknown> => Boolean(value) && typeof value === "object")
    .filter((value) => typeof value.id === "string")
    .map((value) => ({
      id: value.id as string,
      title: typeof value.title === "string" ? value.title : null,
      updated_at: typeof value.updated_at === "string" ? value.updated_at : null,
    }));
}

/**
 * Past chats, grouped by date and searchable. In the expanded sidebar it is the
 * boxed "Chats" row above Projects and opens in place, like Projects does. In
 * the collapsed sidebar the icon opens the same list as a small floating panel.
 * Picking a chat opens it in the small floating chat, so the page you are on
 * stays where it is.
 */
export function ChatHistoryMenu({
  collapsed,
  variant = "menu",
}: {
  collapsed: boolean;
  /** "section" is the boxed Chats row above Projects; "menu" is the plain entry in the Menu list. */
  variant?: "menu" | "section";
}) {
  const { t } = useI18n();
  const { user } = useAuth();
  const inline = variant === "section";
  // The inline Chats section starts open; the floating panel starts closed.
  const [open, setOpen] = useState(inline);
  const [chats, setChats] = useState<HistoryChat[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async (refresh=false) => {
    if (!user) return;
    setLoading(true);
    setFailed(false);
    try {
      const token = await user.getIdToken();
      const response = await fetch(chatApi(refresh ? "/api/dashboard/chats?refresh=1" : "/api/dashboard/chats"), { headers: { Authorization: `Bearer ${token}` } });
      if (!response.ok) throw new Error("Could not load chats.");
      setChats(parseChats(await response.json()));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (inline && user) void load();
  }, [inline, user, load]);

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect && !inline) setAnchor({ left: rect.right + 8, top: Math.max(8, Math.min(rect.top, window.innerHeight - 480)) });
    setSearch("");
    setOpen(true);
    void load();
  }

  // The floating panel closes on an outside click or Escape; the inline section stays open until toggled.
  useEffect(() => {
    if (!open || inline) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, inline]);

  const groups = useMemo(() => groupChatHistory(chats, search), [chats, search]);

  const body = (
    <>
      <div className="flex items-center gap-2 pb-2">
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus={!inline}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("Search")}
            aria-label="Search chats"
            className="h-9 w-full rounded-full border border-border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <button
          type="button"
          onClick={() => void load(true)}
          disabled={loading}
          aria-label="Refresh history"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border hover:bg-muted disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RefreshCw className="h-4 w-4" />}
        </button>
      </div>

      <div className={cn("min-h-0 flex-1 overflow-y-auto pr-1", inline && "max-h-[22rem]")}>
        {failed && <p className="px-2 py-3 text-sm text-destructive">Could not load your chats. Try refresh.</p>}
        {!failed && !loading && groups.length === 0 && (
          <p className="px-2 py-3 text-sm text-muted-foreground">{search ? "No chats match." : "No chats yet."}</p>
        )}
        {groups.map((group) => (
          <section key={group.label} aria-label={group.label} className="pb-2">
            <h3 className="px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground">{group.label}</h3>
            <ul>
              {group.chats.map((chat) => (
                <li key={chat.id}>
                  <button
                    type="button"
                    onPointerEnter={() => prefetchChat(chat.id)}
                    onFocus={() => prefetchChat(chat.id)}
                    onClick={() => {
                      openMiniChat({ chatId: chat.id, title: chat.title ?? "Untitled chat" });
                      if (!inline) setOpen(false);
                    }}
                    className="flex w-full items-center rounded-[8px] px-2 py-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="min-w-0 flex-1 truncate">{chat.title ?? "Untitled chat"}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );

  if (inline) {
    return (
      <div className="mx-2 my-2 rounded-[8px] border border-sidebar-border/60 bg-sidebar-accent/[0.12] p-2 shadow-sm shadow-slate-950/[0.03]">
        <button
          ref={buttonRef}
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls="sidebar-chats-content"
          aria-label={`${open ? "Hide" : "Show"} chats`}
          className={cn(
            "flex w-full items-center justify-between rounded-[8px] px-1 py-1 text-left text-xs font-medium text-sidebar-foreground/55 transition-colors hover:bg-sidebar-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring motion-reduce:transition-none",
            open && "mb-2"
          )}
        >
          <span>{t("Chats")}</span>
          <ChevronDown aria-hidden="true" className={cn("h-3.5 w-3.5 transition-transform", !open && "-rotate-90")} />
        </button>
        <div id="sidebar-chats-content" hidden={!open} className="flex flex-col text-sidebar-foreground">
          {open ? body : null}
        </div>
      </div>
    );
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Chats"
        className={cn(
          "flex w-full items-center rounded-[8px] border border-transparent py-2 text-sm text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/50 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
          collapsed ? "justify-center px-2" : "gap-3 px-2",
          open && "bg-sidebar-accent/60 text-sidebar-foreground"
        )}
      >
        {collapsed ? <History className="h-4 w-4" aria-label="Chats" /> : "Chats"}
      </button>

      {open && anchor && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Chat history"
          style={{ left: anchor.left, top: anchor.top }}
          className="fixed z-50 flex max-h-[min(30rem,calc(100dvh-1rem))] w-[22rem] max-w-[calc(100vw-1rem)] flex-col rounded-[12px] border border-border bg-popover p-2 text-popover-foreground shadow-xl"
        >
          {body}
        </div>
      )}
    </>
  );
}
