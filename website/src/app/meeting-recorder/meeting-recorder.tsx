"use client";

import { useEffect, useRef, useState } from "react";
import { AlertTriangle, AudioLines, Check, Loader2, Square } from "lucide-react";

import { getMeetingBridge } from "@/lib/meetings/meeting-bridge";
import { MeetingCapture, type CaptureState } from "@/lib/meetings/meeting-capture";
import { MeetingCopilotEngine } from "@/lib/meetings/meeting-copilot-engine";
import { fetchCopilotCards } from "@/lib/meetings/meeting-copilot-client";

/** After the meeting ends, keep listening this long before stopping on its own. */
const AUTO_STOP_AFTER_END_MS = 90_000;
const CLOSE_AFTER_MS = 12_000;
const BARS = 5;

function clock(ms: number) {
  const total = Math.floor(ms / 1000);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/**
 * The notetaker's recording pill. It records the meeting's audio into a live
 * transcript saved to the user's account, and stops when asked, or shortly
 * after the meeting ends when that setting is on. Only text is kept.
 */
export function MeetingRecorder() {
  const [state, setState] = useState<CaptureState>("starting");
  const [detail, setDetail] = useState<string | null>(null);
  const [level, setLevel] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [meetingId, setMeetingId] = useState<string | null>(null);
  const capture = useRef<MeetingCapture | null>(null);
  const copilot = useRef<MeetingCopilotEngine | null>(null);
  const started = useRef(false);
  const autoStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    document.documentElement.dataset.rearvyNotetakerOverlay = "true";
    document.body.dataset.rearvyNotetakerOverlay = "true";
    return () => {
      delete document.documentElement.dataset.rearvyNotetakerOverlay;
      delete document.body.dataset.rearvyNotetakerOverlay;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const app = (params.get("app") || "Meeting").slice(0, 80);
    const bridge = getMeetingBridge();
    // Silent copilot: no system notifications (a toast would show in a screen share),
    // and the transcript feeds the private suggestions window.
    const silent = params.get("copilot") === "1";
    // Only recording startup is one-time. Strict Mode and Fast Refresh clean
    // up subscriptions, so every effect setup must reconnect Stop and Ended.
    if (!started.current) {
      started.current = true;
      if (silent && bridge?.copilotCards) {
        copilot.current = new MeetingCopilotEngine({
          fetchCards: fetchCopilotCards,
          onCards: (cards) =>
            void bridge.copilotCards?.(cards.map(({ id, kind, title, body }) => ({ id, kind, title, body }))),
        });
      }
      const next = new MeetingCapture(
        { title: `${app} meeting`, sourceApp: app },
        {
          onState: (value, message) => {
            setState(value);
            setDetail(message ?? null);
            if (value === "failed" && !silent) void bridge?.notify?.("Notetaker stopped", message ?? "Something went wrong.");
            if (value === "stopped" && !silent) void bridge?.notify?.("Meeting notes saved", "Open Rearvy to read the transcript.");
            if (value === "stopping" || value === "stopped" || value === "failed") copilot.current?.stop();
          },
          onTurns: (turns) => copilot.current?.push(turns),
          onLevel: setLevel,
        }
      );
      capture.current = next;
      next
        .start()
        .then(() => setMeetingId(next.meetingId))
        .catch(() => setMeetingId(next.meetingId));
    }

    const stopOnRequest = bridge?.onStopRequested?.(() => void capture.current?.stop());
    const onEnded = bridge?.onEnded?.(() => {
      if (params.get("autoStop") !== "1" || autoStopTimer.current) return;
      autoStopTimer.current = setTimeout(() => void capture.current?.stop(), AUTO_STOP_AFTER_END_MS);
    });
    return () => {
      stopOnRequest?.();
      onEnded?.();
      if (autoStopTimer.current) clearTimeout(autoStopTimer.current);
      autoStopTimer.current = null;
    };
  }, []);

  useEffect(() => {
    if (state !== "recording" && state !== "reconnecting") return;
    const timer = setInterval(() => setElapsed(capture.current?.elapsedMs ?? 0), 1000);
    return () => clearInterval(timer);
  }, [state]);

  useEffect(() => {
    if (state !== "stopped" && state !== "failed") return;
    const timer = setTimeout(() => void getMeetingBridge()?.recorderClosed?.(), CLOSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state]);

  // Maria's notch draws the recording status, so the page reports it while it runs.
  const latest = useRef({ state, level, detail, meetingId });
  latest.current = { state, level, detail, meetingId };
  useEffect(() => {
    const bridge = getMeetingBridge();
    if (!bridge?.reportRecordingStatus) return;
    const app = (new URLSearchParams(window.location.search).get("app") || "Meeting").slice(0, 80);
    const report = () => {
      const current = latest.current;
      void bridge.reportRecordingStatus?.({
        state: current.state,
        app,
        elapsedMs: capture.current?.elapsedMs ?? 0,
        level: current.level,
        meetingId: current.meetingId ?? capture.current?.meetingId ?? null,
        detail: current.detail,
      }).catch(() => undefined);
    };
    report();
    const timer = setInterval(report, 400);
    return () => clearInterval(timer);
  }, []);

  // Leaving the window must never leave the microphone open.
  useEffect(() => {
    const stop = () => void capture.current?.stop();
    window.addEventListener("pagehide", stop);
    return () => window.removeEventListener("pagehide", stop);
  }, []);

  const recording = state === "recording" || state === "reconnecting";

  return (
    <div className="flex h-screen w-screen items-center justify-center p-1">
      <div
        role="status"
        aria-live="polite"
        title={detail ?? (recording ? "Rearvy Notetaker is recording this meeting" : undefined)}
        className="flex flex-col items-center gap-2 rounded-full bg-[#101614] px-2 py-3 text-white shadow-2xl ring-2 ring-emerald-400/70"
      >
        {state === "failed" ? (
          <AlertTriangle className="size-5 text-red-400" aria-label="Notetaker stopped" />
        ) : state === "stopped" ? (
          <button
            type="button"
            aria-label="Open meeting notes"
            onClick={() => meetingId && void getMeetingBridge()?.openNote?.(meetingId)}
            className="rounded-full p-1 text-emerald-300 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            <Check className="size-5" aria-hidden />
          </button>
        ) : state === "starting" || state === "stopping" ? (
          <Loader2 className="size-5 animate-spin text-emerald-300" aria-label={state === "starting" ? "Starting" : "Saving"} />
        ) : (
          <button
            type="button"
            aria-label="Open meeting notes"
            onClick={() => meetingId && void getMeetingBridge()?.openNote?.(meetingId)}
            className="flex h-6 items-end gap-0.5 rounded p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
          >
            {Array.from({ length: BARS }, (_, index) => {
              const shape = [0.5, 0.8, 1, 0.8, 0.5][index];
              const height = state === "reconnecting" ? 0.25 : 0.2 + level * shape * 0.8;
              return (
                <span
                  key={index}
                  className="w-0.5 rounded-full bg-emerald-300 transition-[height] duration-100"
                  style={{ height: `${Math.round(height * 100)}%` }}
                />
              );
            })}
          </button>
        )}

        {recording ? (
          <>
            <span className="text-[10px] tabular-nums text-white/60">{clock(elapsed)}</span>
            <button
              type="button"
              aria-label="Stop and save notes"
              onClick={() => void capture.current?.stop()}
              className="flex size-8 items-center justify-center rounded-full bg-white text-[#101614] hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <Square className="size-3.5 fill-current" aria-hidden />
            </button>
          </>
        ) : state === "starting" ? (
          <AudioLines className="size-4 text-white/40" aria-hidden />
        ) : null}
      </div>
    </div>
  );
}
