"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { LoaderCircle, Pause, Play } from "lucide-react";

const bars = 29;
const idle = Array.from({ length: bars }, () => 5);
function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
}

export function VoiceNoteBubble({ transcript, load, children }: {
  transcript: string;
  load: (signal: AbortSignal) => Promise<Blob>;
  children?: React.ReactNode;
}) {
  const audio = useRef<HTMLAudioElement>(null);
  const request = useRef<AbortController | null>(null);
  const url = useRef("");
  const [peaks, setPeaks] = useState(idle);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const pending = useRef<Promise<void> | null>(null);

  async function analyze(blob: Blob, signal: AbortSignal) {
    const buffer = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(await blob.arrayBuffer());
    if (signal.aborted) return;
    const samples = buffer.getChannelData(0);
    const levels = idle.map((_, i) => {
      const start = Math.floor(i * samples.length / bars);
      const end = Math.floor((i + 1) * samples.length / bars);
      let sum = 0;
      for (let j = start; j < end; j++) sum += samples[j] ** 2;
      return Math.sqrt(sum / Math.max(1, end - start));
    });
    const highest = Math.max(...levels, 0.001);
    setPeaks(levels.map(level => 5 + Math.round(45 * level / highest)));
    setDuration(buffer.duration);
  }

  const prepare = useCallback(() => {
    if (url.current) return Promise.resolve();
    if (pending.current) return pending.current;
    const controller = new AbortController();
    request.current = controller;
    pending.current = load(controller.signal).then(blob => {
      controller.signal.throwIfAborted();
      if (!audio.current) return;
      url.current = URL.createObjectURL(blob);
      audio.current.src = url.current;
      void analyze(blob, controller.signal).catch(() => {});
    }).finally(() => {
      if (request.current === controller) pending.current = null;
    });
    return pending.current;
  }, [load]);

  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = card.current;
    const observer = node && typeof IntersectionObserver !== "undefined" ? new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer?.disconnect();
        void prepare().catch(() => {});
      }
    }) : null;
    if (node) observer?.observe(node);
    return () => {
      observer?.disconnect();
      request.current?.abort();
      pending.current = null;
      if (url.current) URL.revokeObjectURL(url.current);
      url.current = "";
    };
  }, [prepare]);

  async function toggle() {
    const el = audio.current;
    if (!el || loading) return;
    if (!el.paused) { el.pause(); return; }
    setError(false);
    setLoading(true);
    try {
      await prepare();
      if (audio.current !== el) return;
      await el.play();
    } catch {
      if (audio.current === el) setError(true);
    } finally {
      if (audio.current === el) setLoading(false);
    }
  }

  return <div ref={card} className="w-[22rem] max-w-full rounded-[22px] bg-muted px-4 py-3 text-foreground dark:bg-[#25282d]">
    <audio ref={audio} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onEnded={() => { setPlaying(false); setPosition(0); }}
      onTimeUpdate={e => setPosition(e.currentTarget.ended ? 0 : e.currentTarget.currentTime)}
      onDurationChange={e => { if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration); }}
      onError={() => { if (url.current) { URL.revokeObjectURL(url.current); url.current = ""; } setError(true); setPlaying(false); }} />
    <div className="flex h-16 items-center gap-2">
      <button type="button" onClick={toggle} disabled={loading}
        aria-label={loading ? "Loading voice note" : playing ? "Pause voice note" : "Play voice note"}
        className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background">
        {loading ? <LoaderCircle className="size-4 animate-spin" /> : playing ? <Pause className="size-4" fill="currentColor" /> : <Play className="size-4" fill="currentColor" />}
      </button>
      <div aria-hidden="true" className="flex min-w-0 flex-1 items-center justify-between gap-px">
        {peaks.map((height, i) => <span key={i} className="w-1 rounded-full bg-current"
          style={{ height, opacity: position && i / bars < position / duration ? 0.45 : 1 }} />)}
      </div>
      {duration > 0 && <span className="rounded-full bg-foreground px-2.5 py-0.5 text-xs tabular-nums text-background">
        {clock(playing ? Math.max(0, duration - position) : duration)}
      </span>}
    </div>
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="text-sm text-muted-foreground hover:underline">
      {expanded ? "Hide transcription" : "View transcription"}
    </button>
    {expanded && <div className="mt-2"><p className="whitespace-pre-wrap text-sm">{transcript}</p>{children}</div>}
    {error && <p role="status" className="text-sm">Couldn’t play this note. Press play to retry.</p>}
  </div>;
}
