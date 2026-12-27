"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AudioLines, ChevronRight, Loader2, HardDrive, Monitor, RefreshCw, ShieldCheck, Video } from "lucide-react";

import { getMeetingBridge, type MeetingSettings } from "@/lib/meetings/meeting-bridge";
import { NOTES_ON_DEVICE_ONLY, localMeetings } from "@/lib/meetings/meeting-local";
import type { MeetingListItem } from "@/lib/meetings/meeting-store";
import { MariaCallPanel } from "@/components/meetings/maria-call-panel";
import { cn } from "@/lib/utils";

const STATUS_LABEL: Record<MeetingListItem["status"], string> = {
  recording: "Recording",
  processing: "Processing",
  stopped: "Saved",
  complete: "Saved",
};

function parse(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function dayLabel(date: Date | null) {
  if (!date) return "Earlier";
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((startOfDay(new Date()) - startOfDay(date)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

function timeLabel(date: Date | null) {
  return date ? date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
}

function Switch({
  label,
  description,
  checked,
  onChange,
  warn,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  warn?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3.5">
      <div className="min-w-0">
        <p className="text-sm font-medium leading-5">{label}</p>
        <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          checked
            ? warn
              ? "border-amber-500/60 bg-amber-500"
              : "border-emerald-600/60 bg-emerald-600"
            : "border-border bg-muted"
        )}
      >
        <span
          className={cn(
            "inline-block size-3.5 rounded-full bg-white shadow-sm transition-transform",
            checked ? "translate-x-[18px]" : "translate-x-[3px]"
          )}
        />
      </button>
    </div>
  );
}

/** Saved meeting notes, plus the notetaker's desktop settings. */
export function MeetingsList() {
  const [meetings, setMeetings] = useState<MeetingListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [settings, setSettings] = useState<MeetingSettings | null>(null);
  const bridge = getMeetingBridge();

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      if (!getMeetingBridge()?.store) {
        setMeetings([]);
        setError(null);
        return;
      }
      setMeetings(await localMeetings.list());
      setError(null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load your meetings.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    void getMeetingBridge()?.getSettings().then(setSettings).catch(() => undefined);
  }, [load]);

  async function change(patch: Partial<Pick<MeetingSettings, "enabled" | "autoStart" | "autoStop" | "copilot">>) {
    const next = await bridge?.setSettings(patch);
    if (next) setSettings(next);
  }

  const groups = useMemo(() => {
    const result: { label: string; items: MeetingListItem[] }[] = [];
    for (const meeting of meetings ?? []) {
      const label = dayLabel(parse(meeting.startedAt));
      const last = result[result.length - 1];
      if (last && last.label === label) last.items.push(meeting);
      else result.push({ label, items: [meeting] });
    }
    return result;
  }, [meetings]);

  const recording = Boolean(settings?.recording);
  const detecting = Boolean(settings?.enabled);
  const statusTitle = recording
    ? "Taking notes now"
    : !settings
      ? "Desktop app needed"
      : detecting
        ? "Listening for meetings"
        : "Detection is off";
  const statusBody = recording
    ? "Rearvy is transcribing your current call."
    : !settings
      ? "Open Rearvy on your desktop to detect calls and start the notetaker."
      : detecting
        ? "A small card appears when Zoom, Teams, Meet or Webex starts using your microphone."
        : "Turn detection on to be offered the notetaker when a call starts.";

  return (
    <div className="mx-auto max-w-5xl space-y-6 animate-in fade-in duration-500">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">Meetings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Transcripts and notes from your calls. Only text is saved, never the audio.
          </p>
          <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card px-2.5 py-1 text-xs text-muted-foreground">
            <HardDrive className="size-3.5" aria-hidden />
            {NOTES_ON_DEVICE_ONLY} They are never uploaded to the cloud.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 rounded-[8px] border border-border/70 bg-background/70 px-3 py-1.5 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-60 dark:border-white/10"
        >
          <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} aria-hidden />
          Refresh
        </button>
      </header>

      <MariaCallPanel />

      <section
        aria-label="Notetaker status"
        className={cn(
          "flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card px-4 py-4 sm:px-5",
          recording ? "border-red-500/40" : "border-border/70"
        )}
      >
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            className={cn(
              "relative grid size-11 shrink-0 place-items-center rounded-xl border",
              recording
                ? "border-red-500/30 bg-red-500/10 text-red-500"
                : detecting
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                  : "border-border/70 bg-muted text-muted-foreground"
            )}
          >
            {settings ? <AudioLines className="size-5" aria-hidden /> : <Monitor className="size-5" aria-hidden />}
            {recording || detecting ? (
              <span
                aria-hidden
                className={cn(
                  "absolute -right-0.5 -top-0.5 size-2.5 rounded-full",
                  recording ? "animate-pulse bg-red-500" : "bg-emerald-500"
                )}
              />
            ) : null}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">{statusTitle}</p>
            <p className="mt-0.5 max-w-lg text-xs leading-5 text-muted-foreground">{statusBody}</p>
          </div>
        </div>
        {bridge?.startManual ? (
          <button
            type="button"
            onClick={() => void bridge.startManual?.("Meeting")}
            disabled={recording}
            className="inline-flex items-center gap-1.5 rounded-[8px] bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60"
          >
            <AudioLines className="h-3.5 w-3.5" aria-hidden />
            {recording ? "Recording…" : "Start notetaker"}
          </button>
        ) : null}
        {bridge?.startManual ? (
          <button
            type="button"
            onClick={() => void bridge.startManual?.("Meeting", { copilot: true })}
            disabled={recording}
            title="Listens quietly and shows private suggestions only you can see. Ctrl+Alt+H hides them."
            className="inline-flex items-center gap-1.5 rounded-[8px] border border-border/70 px-3.5 py-2 text-xs font-medium transition-colors hover:bg-muted disabled:opacity-60"
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden />
            Start silent copilot
          </button>
        ) : null}
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <section aria-label="Saved meetings" className="min-w-0 space-y-5">
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          {meetings === null && !error ? (
            <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Loading…
            </div>
          ) : meetings && meetings.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 px-6 py-12 text-center">
              <span className="mx-auto grid size-10 place-items-center rounded-xl bg-muted text-muted-foreground">
                <Video className="size-5" aria-hidden />
              </span>
              <p className="mt-3 text-sm font-medium">No meetings yet</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-5 text-muted-foreground">
                {bridge?.store
                  ? "Start the notetaker when a call begins. Its transcript and notes will appear here."
                  : "Meeting notes are stored on your computer, so they only appear in the Rearvy desktop app. Open it to start the notetaker and read your notes."}
              </p>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label}>
                <h2 className="mb-2 px-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  {group.label}
                </h2>
                <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card">
                  {group.items.map((meeting) => {
                    const started = parse(meeting.startedAt);
                    const live = meeting.status === "recording";
                    return (
                      <li key={meeting.id}>
                        <Link
                          href={`/meetings/${encodeURIComponent(meeting.id)}`}
                          className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <span
                            className={cn(
                              "grid size-9 shrink-0 place-items-center rounded-lg",
                              live
                                ? "bg-red-500/10 text-red-500"
                                : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                            )}
                          >
                            <Video className="size-4" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{meeting.title}</span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {timeLabel(started)}
                              {meeting.sourceApp ? ` · ${meeting.sourceApp}` : ""}
                              {" · "}
                              {meeting.turnCount > 0
                                ? `${meeting.turnCount} ${meeting.turnCount === 1 ? "turn" : "turns"}`
                                : "No speech captured"}
                            </span>
                          </span>
                          <span
                            className={cn(
                              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
                              live
                                ? "bg-red-500/10 text-red-600 dark:text-red-400"
                                : "bg-muted text-muted-foreground"
                            )}
                          >
                            {live ? <span className="size-1.5 animate-pulse rounded-full bg-red-500" /> : null}
                            {STATUS_LABEL[meeting.status]}
                          </span>
                          <ChevronRight
                            className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5"
                            aria-hidden
                          />
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </section>

        {settings ? (
          <aside aria-label="Notetaker settings" className="space-y-3 lg:sticky lg:top-4">
            <div className="rounded-xl border border-border/70 bg-card px-4 py-1 divide-y divide-border/60">
              <Switch
                label="Notice when a meeting starts"
                description={
                  settings.supported
                    ? "A small card offers the notetaker when a call uses your microphone."
                    : "Automatic detection works on Windows. You can still start the notetaker yourself."
                }
                checked={settings.enabled}
                onChange={(value) => void change({ enabled: value })}
              />
              <Switch
                label="Start without asking"
                description="Begin transcribing as soon as a meeting is detected."
                checked={settings.autoStart}
                warn
                onChange={(value) => void change({ autoStart: value })}
              />
              <Switch
                label="Silent copilot"
                description="Listens on its own and whispers pricing help, corrections and answers in a private window that screen sharing and recordings can't capture. Nothing is spoken aloud."
                checked={settings.copilot}
                warn
                onChange={(value) => void change({ copilot: value })}
              />
              <Switch
                label="Stop when the meeting ends"
                description="Save about a minute after the call ends, so nothing is left running."
                checked={settings.autoStop}
                onChange={(value) => void change({ autoStop: value })}
              />
            </div>
            <p className="flex items-start gap-2 px-1 text-xs leading-5 text-muted-foreground">
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              Only turn on &ldquo;Start without asking&rdquo; or &ldquo;Silent copilot&rdquo; if you will tell
              everyone on the call it is being transcribed, as many places require.
            </p>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
