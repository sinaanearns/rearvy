"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Calendar,
  EyeOff,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
} from "lucide-react";

import { meetingsFetch } from "@/lib/meetings/meeting-api";
import { getMeetingBridge } from "@/lib/meetings/meeting-bridge";
import {
  DEFAULT_MARIA_CALL_BOT_NAME,
  isCallSessionLive,
  runsPrivateBackground,
  type CallPresenceMode,
  type MeetingCallSession,
  type UpcomingMeetingItem,
} from "@/lib/meetings/call-presence/types";
import type { BotProviderCapabilities } from "@/lib/meetings/call-presence/provider";
import { cn } from "@/lib/utils";

const AVATAR_TONES = [
  "bg-emerald-600 text-white",
  "bg-blue-600 text-white",
  "bg-amber-600 text-white",
  "bg-violet-600 text-white",
  "bg-rose-600 text-white",
];

const MODE_OPTIONS: Array<{
  id: CallPresenceMode;
  label: string;
  hint: string;
}> = [
  {
    id: "both",
    label: "Both",
    hint: "Maria (Rearvy) joins the call visibly AND runs silent owner-private help in the background.",
  },
  {
    id: "on_call",
    label: "On Call",
    hint: "Maria (Rearvy) joins the call visibly as a participant.",
  },
  {
    id: "background_anonymous",
    label: "Silent",
    hint: "Anonymous background mode only — no visible bot joins the call.",
  },
];

function formatTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime())) return "";
  const now = new Date();
  const sameDay =
    start.getFullYear() === now.getFullYear() &&
    start.getMonth() === now.getMonth() &&
    start.getDate() === now.getDate();
  const dayPrefix = sameDay
    ? "Today"
    : start.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const startStr = start.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const endStr = !Number.isNaN(end.getTime())
    ? end.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : "";
  return endStr && endStr !== startStr
    ? `${dayPrefix}, ${startStr} to ${endStr}`
    : `${dayPrefix}, ${startStr}`;
}

function platformLabel(platform: string): string {
  if (platform === "google_meet") return "Google Meet";
  if (platform === "zoom") return "Zoom";
  if (platform === "teams") return "Microsoft Teams";
  return "Background";
}

function statusBadge(session: MeetingCallSession): { label: string; live: boolean } {
  switch (session.status) {
    case "joining":
      return { label: `${session.botDisplayName} · Joining…`, live: true };
    case "in_waiting_room":
      return { label: `${session.botDisplayName} · Waiting room`, live: true };
    case "in_call":
      return {
        label:
          session.presenceMode === "both"
            ? `${session.botDisplayName} · On call + Silent`
            : `${session.botDisplayName} · In call`,
        live: true,
      };
    case "speaking":
      return { label: `${session.botDisplayName} · Speaking`, live: true };
    case "background_active":
      return {
        label:
          session.presenceMode === "both"
            ? `${session.botDisplayName} · Silent background active`
            : `${session.botDisplayName} · Anonymous background`,
        live: true,
      };
    case "leaving":
      return { label: "Leaving…", live: false };
    case "ended":
      return { label: "Ended", live: false };
    case "failed":
      return { label: "Could not join", live: false };
    default:
      return { label: "Scheduled", live: true };
  }
}

export function MariaCallPanel() {
  const [upcoming, setUpcoming] = useState<UpcomingMeetingItem[]>([]);
  const [activeSession, setActiveSession] = useState<MeetingCallSession | null>(null);
  const [recentSessions, setRecentSessions] = useState<MeetingCallSession[]>([]);
  const [capabilities, setCapabilities] = useState<BotProviderCapabilities | null>(null);
  const [calendarConnected, setCalendarConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedMode, setSelectedMode] = useState<CallPresenceMode>("both");
  const [joinUrl, setJoinUrl] = useState("");
  const [joinTitle, setJoinTitle] = useState("");
  const [speakInput, setSpeakInput] = useState("");
  const [privateInput, setPrivateInput] = useState("");

  const lastPushedCardIdsRef = useRef<string>("");

  const loadUpcoming = useCallback(async () => {
    try {
      const data = await meetingsFetch("/api/meetings/upcoming");
      const nextUpcoming = Array.isArray(data.upcoming)
        ? (data.upcoming as UpcomingMeetingItem[])
        : [];
      const nextActive = Array.isArray(data.activeSessions)
        ? (data.activeSessions as MeetingCallSession[])
        : [];
      const nextRecent = Array.isArray(data.recentSessions)
        ? (data.recentSessions as MeetingCallSession[])
        : [];
      setUpcoming(nextUpcoming);
      setActiveSession((prev) => {
        if (nextActive.length > 0) return nextActive[0];
        if (prev && isCallSessionLive(prev.status)) return prev;
        return null;
      });
      setRecentSessions(nextRecent);
      if (data.capabilities && typeof data.capabilities === "object") {
        setCapabilities(data.capabilities as BotProviderCapabilities);
      }
      setCalendarConnected(Boolean(data.calendarConnected));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Maria call sessions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUpcoming();
  }, [loadUpcoming]);

  // Poll the active call session every 3 seconds while live.
  useEffect(() => {
    if (!activeSession || !isCallSessionLive(activeSession.status)) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const data = await meetingsFetch(
          `/api/meetings/call/${encodeURIComponent(activeSession.id)}`
        );
        if (!cancelled && data.session) {
          setActiveSession(data.session as MeetingCallSession);
        }
      } catch {
        // Keep last good state on transient poll hiccup.
      }
    };
    const timer = window.setInterval(() => void poll(), 3_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeSession?.id, activeSession?.status]);

  // Desktop hybrid handoff: mirror owner-private copilot cards to Electron's screen-share-excluded overlay.
  useEffect(() => {
    if (!activeSession || !runsPrivateBackground(activeSession.presenceMode)) return;
    const bridge = getMeetingBridge();
    if (!bridge?.copilotCards) return;
    const cards = activeSession.privateCopilotCards.slice(0, 6);
    const sig = cards.map((c) => c.id).join(",");
    if (!sig || sig === lastPushedCardIdsRef.current) return;
    lastPushedCardIdsRef.current = sig;
    void bridge
      .copilotCards(
        cards.map((c) => ({
          id: c.id,
          kind: c.kind,
          title: c.title,
          body: c.body,
        }))
      )
      .catch(() => undefined);
  }, [activeSession]);

  async function startMariaSession(payload: {
    meetingUrl?: string;
    calendarEventId?: string;
    title?: string;
    attendees?: UpcomingMeetingItem["attendees"];
    presenceMode?: CallPresenceMode;
  }) {
    setBusy(true);
    setError(null);
    setNotice(null);
    const mode = payload.presenceMode ?? selectedMode;
    try {
      const data = await meetingsFetch("/api/meetings/call", {
        method: "POST",
        body: JSON.stringify({
          ...payload,
          presenceMode: mode,
          botDisplayName: DEFAULT_MARIA_CALL_BOT_NAME,
        }),
      });
      const session = data.session as MeetingCallSession | undefined;
      if (session) {
        setActiveSession(session);
        setJoinUrl("");
        setJoinTitle("");
      }
      if (typeof data.notice === "string" && data.notice) {
        setNotice(data.notice);
      }
      // If Desktop app is present and anonymous background is active, also engage Desktop silent copilot.
      const bridge = getMeetingBridge();
      if (bridge?.startManual && mode === "background_anonymous") {
        void bridge.startManual(payload.title || "Meeting", { copilot: true }).catch(() => undefined);
      }
      void loadUpcoming();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add Maria (Rearvy) to this call.");
    } finally {
      setBusy(false);
    }
  }

  async function switchMode(mode: CallPresenceMode) {
    if (!activeSession) {
      setSelectedMode(mode);
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await meetingsFetch(
        `/api/meetings/call/${encodeURIComponent(activeSession.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ presenceMode: mode }),
        }
      );
      if (data.session) setActiveSession(data.session as MeetingCallSession);
      if (typeof data.notice === "string" && data.notice) setNotice(data.notice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch Maria's mode.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleVoiceMode() {
    if (!activeSession) return;
    const nextVoice =
      activeSession.voiceMode === "wake_word_active" ? "muted_until_asked" : "wake_word_active";
    setBusy(true);
    setError(null);
    try {
      const data = await meetingsFetch(
        `/api/meetings/call/${encodeURIComponent(activeSession.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ voiceMode: nextVoice }),
        }
      );
      if (data.session) setActiveSession(data.session as MeetingCallSession);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update Maria's voice mode.");
    } finally {
      setBusy(false);
    }
  }

  async function triggerSpeak(options: {
    text?: string;
    prompt?: string;
    promoteCardId?: string;
    promoteActionId?: string;
    deliverVia?: "audio" | "chat";
  }) {
    if (!activeSession) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await meetingsFetch(
        `/api/meetings/call/${encodeURIComponent(activeSession.id)}/speak`,
        {
          method: "POST",
          body: JSON.stringify(options),
        }
      );
      if (data.session) setActiveSession(data.session as MeetingCallSession);
      if (typeof data.notice === "string" && data.notice) setNotice(data.notice);
      if (options.text || options.prompt) setSpeakInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not deliver Maria's reply.");
    } finally {
      setBusy(false);
    }
  }

  async function askPrivateBackground() {
    if (!activeSession || !privateInput.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const data = await meetingsFetch(
        `/api/meetings/call/${encodeURIComponent(activeSession.id)}/background`,
        {
          method: "POST",
          body: JSON.stringify({ action: "ask", instruction: privateInput.trim() }),
        }
      );
      if (data.session) setActiveSession(data.session as MeetingCallSession);
      setPrivateInput("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not run private background task.");
    } finally {
      setBusy(false);
    }
  }

  async function leaveCall() {
    if (!activeSession) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const data = await meetingsFetch(
        `/api/meetings/call/${encodeURIComponent(activeSession.id)}/leave`,
        { method: "POST" }
      );
      if (data.session) {
        const finalized = data.session as MeetingCallSession;
        setActiveSession(null);
        setRecentSessions((prev) => [finalized, ...prev.filter((s) => s.id !== finalized.id)].slice(0, 10));
      }
      void loadUpcoming();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not leave the call.");
    } finally {
      setBusy(false);
    }
  }

  const badge = useMemo(
    () => (activeSession ? statusBadge(activeSession) : null),
    [activeSession]
  );

  return (
    <section
      aria-label="Maria (Rearvy) live call presence"
      className="space-y-4 rounded-xl border border-border/70 bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
              <PhoneCall className="size-4 text-primary" aria-hidden />
              Maria (Rearvy) on Calls
            </span>
            <span className="rounded-full border border-border/70 bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {capabilities?.configured
                ? `Bot ready (${capabilities.activeProvider})`
                : "Silent background ready"}
            </span>
          </div>
          <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
            Add <strong>Maria (Rearvy)</strong> to Google Meet, Zoom, or Teams visibly, run her
            anonymously in the background, or run both together with a strict public/private firewall.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div
            role="radiogroup"
            aria-label="Maria call mode"
            className="inline-flex rounded-[8px] border border-border/70 bg-background/70 p-0.5"
          >
            {MODE_OPTIONS.map((opt) => {
              const active = (activeSession?.presenceMode ?? selectedMode) === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  title={opt.hint}
                  disabled={busy}
                  onClick={() => void switchMode(opt.id)}
                  className={cn(
                    "rounded-[6px] px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => void loadUpcoming()}
            disabled={loading || busy}
            title="Refresh upcoming calendar meetings"
            className="inline-flex size-8 items-center justify-center rounded-[8px] border border-border/70 bg-background/70 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} aria-hidden />
          </button>
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      {notice ? (
        <p className="rounded-lg border border-border/70 bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
          {notice}
        </p>
      ) : null}

      {/* Active Dual-Lane Live Call Console */}
      {activeSession ? (
        <div className="space-y-4 rounded-xl border border-primary/30 bg-background/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                {badge ? (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium",
                      badge.live
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {badge.live ? (
                      <span className="size-1.5 animate-pulse rounded-full bg-emerald-500" />
                    ) : null}
                    {badge.label}
                  </span>
                ) : null}
                <span className="text-xs text-muted-foreground">
                  {platformLabel(activeSession.platform)}
                </span>
              </div>
              <p className="mt-1 truncate text-sm font-semibold">{activeSession.title}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeSession.presenceMode !== "background_anonymous" ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void toggleVoiceMode()}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 py-1.5 text-xs font-medium transition-colors",
                    activeSession.voiceMode === "wake_word_active"
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                      : "border-border/70 bg-background text-muted-foreground hover:bg-muted"
                  )}
                >
                  {activeSession.voiceMode === "wake_word_active" ? (
                    <Mic className="size-3.5" aria-hidden />
                  ) : (
                    <MicOff className="size-3.5" aria-hidden />
                  )}
                  {activeSession.voiceMode === "wake_word_active"
                    ? '"Hey Maria" live'
                    : "Muted until asked"}
                </button>
              ) : null}

              <button
                type="button"
                disabled={busy}
                onClick={() => void leaveCall()}
                className="inline-flex items-center gap-1.5 rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive transition-colors hover:bg-destructive/20 disabled:opacity-60"
              >
                <PhoneOff className="size-3.5" aria-hidden />
                End &amp; summarize
              </button>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Lane 1: Public Call Lane */}
            <div className="space-y-3 rounded-lg border border-border/70 bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <Volume2 className="size-3.5 text-primary" aria-hidden />
                  Public Call Lane ({activeSession.botDisplayName})
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {activeSession.publicTurns.length} turns
                </span>
              </div>

              <div className="max-h-44 space-y-2 overflow-y-auto pr-1 text-xs">
                {activeSession.publicTurns.length === 0 ? (
                  <p className="py-4 text-center text-muted-foreground">
                    Listening for live speech… Transcript turns appear here in real time.
                  </p>
                ) : (
                  activeSession.publicTurns.slice(-12).map((turn) => (
                    <div key={turn.order} className="leading-5">
                      <span className="font-medium text-foreground">{turn.speaker}: </span>
                      <span className="text-muted-foreground">{turn.text}</span>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!speakInput.trim()) return;
                  void triggerSpeak({ prompt: speakInput.trim(), deliverVia: "audio" });
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={speakInput}
                  onChange={(e) => setSpeakInput(e.target.value)}
                  placeholder="Tell Maria what to say aloud on the call…"
                  disabled={busy}
                  className="h-8 min-w-0 flex-1 rounded-[8px] border border-border/70 bg-background px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="submit"
                  disabled={busy || !speakInput.trim()}
                  title="Have Maria speak this aloud on the call"
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] bg-primary px-2.5 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  <Volume2 className="size-3.5" aria-hidden />
                  Speak
                </button>
                <button
                  type="button"
                  disabled={busy || !speakInput.trim()}
                  title="Post to meeting chat instead of speaking"
                  onClick={() =>
                    void triggerSpeak({ text: speakInput.trim(), deliverVia: "chat" })
                  }
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] border border-border/70 px-2 text-xs font-medium hover:bg-muted disabled:opacity-50"
                >
                  <MessageSquare className="size-3.5" aria-hidden />
                </button>
              </form>
            </div>

            {/* Lane 2: Owner-Private Background Lane */}
            <div className="space-y-3 rounded-lg border border-border/70 bg-card p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <EyeOff className="size-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  Private Background Lane (Only you)
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <ShieldCheck className="size-3" aria-hidden />
                  Firewall on
                </span>
              </div>

              <div className="max-h-44 space-y-2 overflow-y-auto pr-1 text-xs">
                {activeSession.privateCopilotCards.length === 0 &&
                activeSession.backgroundActions.length === 0 ? (
                  <p className="py-4 text-center text-muted-foreground">
                    Ask Maria privately below (pricing, fact checks, workspace notes). Nothing here
                    is shared on the call unless you tap <strong>Have Maria say this</strong>.
                  </p>
                ) : (
                  <>
                    {activeSession.backgroundActions.slice(0, 5).map((act) => (
                      <div
                        key={act.id}
                        className="space-y-1.5 rounded-lg border border-border/60 bg-background/70 p-2.5"
                      >
                        <p className="font-medium text-foreground">{act.instruction}</p>
                        <p className="leading-5 text-muted-foreground">{act.answer}</p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void triggerSpeak({
                                promoteActionId: act.id,
                                deliverVia: "audio",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 px-2 py-0.5 text-[11px] font-medium hover:bg-muted"
                          >
                            <Volume2 className="size-3" aria-hidden />
                            Have Maria say this
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void triggerSpeak({
                                promoteActionId: act.id,
                                deliverVia: "chat",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 px-2 py-0.5 text-[11px] font-medium hover:bg-muted"
                          >
                            <MessageSquare className="size-3" aria-hidden />
                            Post to chat
                          </button>
                        </div>
                      </div>
                    ))}

                    {activeSession.privateCopilotCards.slice(0, 5).map((card) => (
                      <div
                        key={card.id}
                        className="space-y-1.5 rounded-lg border border-border/60 bg-background/70 p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-foreground">{card.title}</span>
                          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase text-muted-foreground">
                            {card.kind}
                          </span>
                        </div>
                        <p className="leading-5 text-muted-foreground">{card.body}</p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void triggerSpeak({
                                promoteCardId: card.id,
                                deliverVia: "audio",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 px-2 py-0.5 text-[11px] font-medium hover:bg-muted"
                          >
                            <Volume2 className="size-3" aria-hidden />
                            Have Maria say this
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void triggerSpeak({
                                promoteCardId: card.id,
                                deliverVia: "chat",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-[6px] border border-border/70 px-2 py-0.5 text-[11px] font-medium hover:bg-muted"
                          >
                            <MessageSquare className="size-3" aria-hidden />
                            Post to chat
                          </button>
                        </div>
                      </div>
                    ))}
                  </>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void askPrivateBackground();
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  value={privateInput}
                  onChange={(e) => setPrivateInput(e.target.value)}
                  placeholder="Ask Maria privately in the background…"
                  disabled={busy}
                  className="h-8 min-w-0 flex-1 rounded-[8px] border border-border/70 bg-background px-2.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <button
                  type="submit"
                  disabled={busy || !privateInput.trim()}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[8px] border border-border/70 bg-muted/60 px-2.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
                >
                  <Sparkles className="size-3.5" aria-hidden />
                  Ask
                </button>
              </form>
            </div>
          </div>
        </div>
      ) : null}

      {/* Upcoming Google Calendar Meetings Cards */}
      {loading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          Checking upcoming calendar calls…
        </div>
      ) : upcoming.length > 0 ? (
        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Calendar className="size-3.5" aria-hidden />
            Upcoming calls from your calendar
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {upcoming.slice(0, 6).map((meeting) => {
              const isJoined = Boolean(meeting.activeSessionId);
              return (
                <div
                  key={meeting.calendarEventId}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-border/70 bg-background/70 p-3.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-semibold">{meeting.title}</p>
                      <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                        {platformLabel(meeting.platform)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatTimeRange(meeting.startTime, meeting.endTime)}
                    </p>

                    {meeting.attendees.length > 0 ? (
                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        {meeting.attendees.slice(0, 5).map((person, idx) => (
                          <span
                            key={`${meeting.calendarEventId}-${person.email || person.name}-${idx}`}
                            title={person.name}
                            className={cn(
                              "inline-grid size-7 place-items-center rounded-full text-[11px] font-semibold",
                              AVATAR_TONES[idx % AVATAR_TONES.length]
                            )}
                          >
                            {person.initials}
                          </span>
                        ))}
                        {meeting.attendees.length > 5 ? (
                          <span className="inline-grid size-7 place-items-center rounded-full bg-muted text-[10px] font-medium text-muted-foreground">
                            +{meeting.attendees.length - 5}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    disabled={busy || isJoined}
                    onClick={() =>
                      void startMariaSession({
                        calendarEventId: meeting.calendarEventId,
                        meetingUrl: meeting.meetingUrl,
                        title: meeting.title,
                        attendees: meeting.attendees,
                      })
                    }
                    className={cn(
                      "inline-flex w-full items-center justify-center gap-1.5 rounded-[8px] px-3 py-2 text-xs font-medium transition-opacity",
                      isJoined
                        ? "border border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-60"
                    )}
                  >
                    {isJoined ? (
                      <>
                        <PhoneCall className="size-3.5" aria-hidden />
                        Maria (Rearvy) active
                      </>
                    ) : (
                      <>
                        <Plus className="size-3.5" aria-hidden />
                        Add Maria (Rearvy)
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      ) : !calendarConnected ? (
        <p className="text-xs text-muted-foreground">
          Connect Google Calendar in Integrations to see one-click upcoming call cards here, or
          paste any Meet / Zoom / Teams link below.
        </p>
      ) : null}

      {/* Paste Link / Start Silent Background Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void startMariaSession({
            meetingUrl: joinUrl.trim() || undefined,
            title: joinTitle.trim() || (selectedMode === "background_anonymous" ? "Silent Background Call" : "Live Call"),
            presenceMode: selectedMode,
          });
        }}
        className="flex flex-wrap items-center gap-2 pt-1"
      >
        <input
          type="text"
          value={joinTitle}
          onChange={(e) => setJoinTitle(e.target.value)}
          placeholder="Call title (optional)"
          disabled={busy}
          className="h-9 w-40 rounded-[8px] border border-border/70 bg-background px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:w-44"
        />
        <input
          type="url"
          value={joinUrl}
          onChange={(e) => setJoinUrl(e.target.value)}
          placeholder={
            selectedMode === "background_anonymous"
              ? "Meeting link (optional in Silent mode)"
              : "Paste Google Meet, Zoom, or Teams link…"
          }
          disabled={busy}
          className="h-9 min-w-[200px] flex-1 rounded-[8px] border border-border/70 bg-background px-3 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button
          type="submit"
          disabled={busy || (selectedMode !== "background_anonymous" && !joinUrl.trim())}
          className="inline-flex h-9 items-center gap-1.5 rounded-[8px] bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
          {selectedMode === "background_anonymous"
            ? "Start Maria (Silent)"
            : "Add Maria (Rearvy)"}
        </button>
      </form>

      {/* Recent Maria Call Summaries */}
      {recentSessions.length > 0 ? (
        <div className="space-y-1.5 border-t border-border/60 pt-3">
          <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            Recent Maria (Rearvy) call sessions
          </p>
          <ul className="space-y-1.5">
            {recentSessions.slice(0, 3).map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">{s.title}</p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {platformLabel(s.platform)} · {s.presenceMode.replace("_", " ")} ·{" "}
                    {s.publicTurns.length} turns
                    {s.summary?.overview ? ` · ${s.summary.overview}` : ""}
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {s.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
