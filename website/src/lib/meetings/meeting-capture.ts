"use client";

import { getIdToken } from "@/lib/firebase/auth";
import { localMeetings } from "./meeting-local";
import type { MeetingTurn } from "./meeting-model";
import { MeetingTurnBook, floatToPcm16 } from "./meeting-turn-book";

const SAMPLE_RATE = 16_000;
const WS_URL = "wss://streaming.assemblyai.com/v3/ws";
const SAVE_INTERVAL_MS = 15_000;
const TERMINATE_WAIT_MS = 6_000;
/** Audio held while a (re)connection is being made: about 20 seconds. */
const MAX_QUEUED_CHUNKS = 80;
const MAX_RECONNECTS = 6;

export type CaptureState = "starting" | "recording" | "reconnecting" | "stopping" | "stopped" | "failed";

export type CaptureEvents = {
  onState: (state: CaptureState, detail?: string) => void;
  /** Called whenever the transcript changes. */
  onTurns?: (turns: MeetingTurn[]) => void;
  /** Called with the input level (0..1) about ten times a second, for the waveform. */
  onLevel?: (level: number) => void;
};

async function authedJson(path: string, init: RequestInit = {}) {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to Rearvy to take meeting notes.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...init, headers, cache: "no-store" });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : `Request failed (${response.status}).`);
  }
  return payload;
}

/**
 * Captures a meeting's audio (the other people through system audio, you
 * through the microphone), streams it to AssemblyAI for live transcription, and
 * saves the transcript to this device as it grows. Notes never go to the cloud.
 *
 * Nothing is recorded to disk and no audio is stored: only the transcript text
 * is kept. The permanent AssemblyAI key never reaches this page; it opens each
 * session with a two-minute token from `/api/meetings/stream-token`.
 */
export class MeetingCapture {
  private readonly book = new MeetingTurnBook();
  private context: AudioContext | null = null;
  private streams: MediaStream[] = [];
  private processor: ScriptProcessorNode | null = null;
  private socket: WebSocket | null = null;
  private queue: ArrayBuffer[] = [];
  private startedAt = 0;
  private saveTimer: ReturnType<typeof setInterval> | null = null;
  private lastSavedSize = -1;
  private lastSavedSignature = "";
  private reconnects = 0;
  private stopping = false;
  private finished: Promise<void> | null = null;
  meetingId: string | null = null;

  constructor(
    private readonly options: { title: string; sourceApp: string | null },
    private readonly events: CaptureEvents
  ) {}

  /** Creates the meeting record, opens the audio, and begins streaming. */
  async start() {
    this.events.onState("starting");
    try {
      const created = await localMeetings.create({ title: this.options.title, sourceApp: this.options.sourceApp });
      this.meetingId = created.id;

      await this.openAudio();
      this.startedAt = Date.now();
      this.book.beginSession(0);
      await this.connect();
      this.saveTimer = setInterval(() => void this.save().catch(() => undefined), SAVE_INTERVAL_MS);
      this.events.onState("recording");
    } catch (error) {
      await this.teardownAudio();
      // A meeting that never started recording would otherwise sit in the list as "Recording".
      if (this.meetingId) {
        await localMeetings.remove(this.meetingId).catch(() => undefined);
        this.meetingId = null;
      }
      this.events.onState("failed", error instanceof Error ? error.message : "Could not start the notetaker.");
      throw error;
    }
  }

  private async openAudio() {
    // System audio: the desktop app grants loopback capture to this window only.
    const display = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    display.getVideoTracks().forEach((track) => {
      track.stop();
      display.removeTrack(track);
    });
    if (display.getAudioTracks().length === 0) {
      throw new Error("Could not capture the meeting's audio.");
    }
    this.streams.push(display);

    // The user's own voice. Without it the other side is still transcribed.
    try {
      this.streams.push(
        await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        })
      );
    } catch {
      this.events.onState("starting", "Microphone unavailable; transcribing the meeting audio only.");
    }

    const context = new AudioContext({ sampleRate: SAMPLE_RATE });
    this.context = context;
    const mix = context.createGain();
    for (const stream of this.streams) {
      if (stream.getAudioTracks().length > 0) context.createMediaStreamSource(stream).connect(mix);
    }
    // ScriptProcessor is deprecated but needs no extra worker file, which the
    // desktop app's content policy would otherwise have to allow.
    const processor = context.createScriptProcessor(4096, 1, 1);
    this.processor = processor;
    processor.onaudioprocess = (event) => {
      const samples = event.inputBuffer.getChannelData(0);
      let peak = 0;
      for (let index = 0; index < samples.length; index += 64) peak = Math.max(peak, Math.abs(samples[index]));
      this.events.onLevel?.(Math.min(1, peak * 2));
      this.send(floatToPcm16(samples).buffer as ArrayBuffer);
    };
    mix.connect(processor);
    // The processor only runs while connected to a destination; it outputs silence.
    const mute = context.createGain();
    mute.gain.value = 0;
    processor.connect(mute);
    mute.connect(context.destination);
  }

  private send(chunk: ArrayBuffer) {
    const socket = this.socket;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(chunk);
      return;
    }
    if (this.queue.length >= MAX_QUEUED_CHUNKS) this.queue.shift();
    this.queue.push(chunk);
  }

  private async connect() {
    const { token } = (await authedJson("/api/meetings/stream-token", { method: "POST" })) as { token?: string };
    if (!token) throw new Error("Could not start meeting transcription.");
    const url = new URL(WS_URL);
    url.searchParams.set("token", token);
    url.searchParams.set("sample_rate", String(SAMPLE_RATE));
    url.searchParams.set("encoding", "pcm_s16le");
    url.searchParams.set("speech_model", "universal-3-6-pro");
    url.searchParams.set("speaker_labels", "true");
    url.searchParams.set("max_speakers", "10");

    await new Promise<void>((resolve, reject) => {
      const socket = new WebSocket(url.toString());
      this.socket = socket;
      let opened = false;
      socket.onopen = () => {
        opened = true;
        for (const chunk of this.queue.splice(0)) socket.send(chunk);
        resolve();
      };
      socket.onmessage = (message) => {
        if (typeof message.data !== "string") return;
        try {
          const parsed = JSON.parse(message.data) as { type?: string };
          if (this.book.apply(parsed)) this.events.onTurns?.(this.book.turns());
          if (parsed.type === "Termination") this.terminationResolver?.();
        } catch {
          // A malformed frame is skipped; the next one carries the state.
        }
      };
      socket.onerror = () => {
        if (!opened) reject(new Error("Could not reach the transcription service."));
      };
      socket.onclose = () => {
        this.terminationResolver?.();
        if (!this.stopping && this.socket === socket) void this.reconnect();
      };
    });
  }

  private terminationResolver: (() => void) | null = null;

  /** The service ends a session after at most three hours, or when the network drops. */
  private async reconnect() {
    if (this.stopping || this.reconnects >= MAX_RECONNECTS) {
      if (!this.stopping) {
        this.events.onState("failed", "Lost the connection to transcription. Your notes so far are saved on this device.");
        await this.stop();
      }
      return;
    }
    this.reconnects += 1;
    this.events.onState("reconnecting");
    await new Promise((resolve) => setTimeout(resolve, Math.min(1000 * this.reconnects, 5000)));
    if (this.stopping) return;
    try {
      this.book.beginSession(Date.now() - this.startedAt);
      await this.connect();
      this.events.onState("recording");
    } catch {
      void this.reconnect();
    }
  }

  private async save(status?: "complete") {
    if (!this.meetingId) return;
    const turns = this.book.turns();
    const signature = `${turns.length}:${turns.at(-1)?.text.length ?? 0}:${turns.map((t) => t.speaker).join("").length}`;
    if (!status && turns.length === this.lastSavedSize && signature === this.lastSavedSignature) return;
    await localMeetings.update(this.meetingId, { turns, ...(status ? { status } : {}) });
    this.lastSavedSize = turns.length;
    this.lastSavedSignature = signature;
  }

  private async teardownAudio() {
    this.processor?.disconnect();
    this.processor = null;
    for (const stream of this.streams) stream.getTracks().forEach((track) => track.stop());
    this.streams = [];
    if (this.context && this.context.state !== "closed") await this.context.close().catch(() => undefined);
    this.context = null;
  }

  /** Stops listening, lets the service finish the last turns, and saves the transcript. */
  stop(): Promise<void> {
    if (this.finished) return this.finished;
    this.finished = (async () => {
      this.stopping = true;
      this.events.onState("stopping");
      if (this.saveTimer) clearInterval(this.saveTimer);
      this.saveTimer = null;
      await this.teardownAudio();

      const socket = this.socket;
      if (socket && socket.readyState === WebSocket.OPEN) {
        const terminated = new Promise<void>((resolve) => {
          this.terminationResolver = resolve;
          setTimeout(resolve, TERMINATE_WAIT_MS);
        });
        socket.send(JSON.stringify({ type: "Terminate" }));
        await terminated;
      }
      socket?.close();
      this.socket = null;

      try {
        await this.save("complete");
        this.events.onTurns?.(this.book.turns());
        this.events.onState("stopped");
      } catch (error) {
        this.events.onState("failed", error instanceof Error ? error.message : "Could not save the transcript.");
      }
    })();
    return this.finished;
  }

  get elapsedMs() {
    return this.startedAt ? Date.now() - this.startedAt : 0;
  }
}
