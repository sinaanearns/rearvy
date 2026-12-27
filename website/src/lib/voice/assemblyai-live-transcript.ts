"use client";

import { getIdToken } from "@/lib/firebase/auth";
import { floatToPcm16 } from "@/lib/meetings/meeting-turn-book";

/**
 * Live transcript fallback for voice capture when the browser's Web Speech API
 * cannot provide in-flight text.
 *
 * It reuses the server-side AssemblyAI streaming setup that already powers
 * meeting notes: a short-lived streaming token is minted by
 * `/api/meetings/stream-token` (the permanent key stays on the server) and the
 * microphone is streamed to `wss://streaming.assemblyai.com/v3/ws` as raw
 * 16 kHz mono PCM. Only a transient preview text is produced here; the final
 * recording still goes through the authenticated transcription endpoint, which
 * replaces this preview on Stop.
 */

const STREAM_WS_URL = "wss://streaming.assemblyai.com/v3/ws";
const STREAM_SAMPLE_RATE = 16_000;
const STREAM_TOKEN_PATH = "/api/meetings/stream-token";
/** Roughly 50 ms of 16 kHz mono PCM, as AssemblyAI's protocol guide recommends. */
const SEND_INTERVAL_MS = 50;
const CONNECT_WAIT_MS = 10_000;

export type AssemblyAiLiveTurn = {
  order: number;
  text: string;
};

/**
 * Keeps the latest `Turn` frame per `turn_order`. AssemblyAI sends a turn
 * several times while speech is in flight and once more when it ends; the
 * latest frame for an order replaces the earlier ones.
 */
export class AssemblyAiLiveTranscriptBook {
  private readonly turnsByOrder = new Map<number, string>();
  private highestOrder = -1;

  /** Applies one parsed server message. Returns true when the transcript changed. */
  apply(message: unknown): boolean {
    if (!message || typeof message !== "object") return false;
    const record = message as Record<string, unknown>;
    if (record.type !== "Turn") return false;

    const turnOrder = record.turn_order;
    const transcript = typeof record.transcript === "string" ? record.transcript.trim() : "";
    if (typeof turnOrder !== "number" || !Number.isInteger(turnOrder) || turnOrder < 0 || !transcript) {
      return false;
    }

    this.turnsByOrder.set(turnOrder, transcript);
    this.highestOrder = Math.max(this.highestOrder, turnOrder);
    return true;
  }

  turns(): AssemblyAiLiveTurn[] {
    const turns: AssemblyAiLiveTurn[] = [];
    for (let order = 0; order <= this.highestOrder; order += 1) {
      const text = this.turnsByOrder.get(order);
      if (text) turns.push({ order, text });
    }
    return turns;
  }

  /** The cumulative live transcript text, matching what Web Speech preview provides. */
  text(): string {
    return this.turns()
      .map((turn) => turn.text)
      .join(" ");
  }

  clear() {
    this.turnsByOrder.clear();
    this.highestOrder = -1;
  }
}

async function fetchStreamToken() {
  const token = await getIdToken();
  const response = await fetch(STREAM_TOKEN_PATH, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : `Stream token failed (${response.status}).`);
  }
  if (typeof payload.token !== "string" || !payload.token) {
    throw new Error("Live transcription did not return a streaming token.");
  }
  return payload.token;
}

export type AssemblyAiLiveTranscriptOptions = {
  stream: MediaStream;
  onTranscript: (text: string) => void;
  onError?: (error: Error) => void;
};

/**
 * One bounded streaming session for a single voice recording. `start()` opens
 * the WebSocket and begins pumping microphone audio; `stop()` unsubscribes
 * classes, closes the socket, and releases nothing the caller owns (the shared
 * MediaStream stays with the recorder).
 */
export class AssemblyAiLiveTranscriptSession {
  private readonly options: AssemblyAiLiveTranscriptOptions;
  private readonly book = new AssemblyAiLiveTranscriptBook();
  private context: AudioContext | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private sendTimer: ReturnType<typeof setInterval> | null = null;
  private socket: WebSocket | null = null;
  private pending: ArrayBuffer[] = [];
  private startedAt = 0;
  private stopping = false;

  constructor(options: AssemblyAiLiveTranscriptOptions) {
    this.options = options;
  }

  async start() {
    try {
      const streamToken = await fetchStreamToken();
      if (this.stopping) return;

      const url = new URL(STREAM_WS_URL);
      url.searchParams.set("token", streamToken);
      url.searchParams.set("sample_rate", String(STREAM_SAMPLE_RATE));
      url.searchParams.set("encoding", "pcm_s16le");
      url.searchParams.set("speech_model", "universal-3-6-pro");

      this.socket = new WebSocket(url.toString());
      this.socket.binaryType = "arraybuffer";
      await this.awaitSocketOpen();
      if (this.stopping) return;

      this.openAudio();
    } catch (error) {
      this.cleanup();
      if (!this.stopping) {
        this.options.onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  private awaitSocketOpen() {
    const socket = this.socket;
    if (!socket) return Promise.resolve();

    return new Promise<void>((resolve, reject) => {
      const settle = (settled: "open" | "error") => {
        window.clearTimeout(timeout);
        socket.removeEventListener("open", onOpen);
        socket.removeEventListener("error", onError);
        socket.removeEventListener("close", onError);
        if (settled === "open") resolve();
      };
      const onOpen = () => settle("open");
      const onError = () => {
        settle("error");
        reject(new Error("Could not reach the live transcription service."));
      };
      const timeout = window.setTimeout(onError, CONNECT_WAIT_MS);

      socket.addEventListener("open", onOpen, { once: true });
      socket.addEventListener("error", onError, { once: true });
      socket.addEventListener("close", onError, { once: true });
    });
  }

  private openAudio() {
    const context = new AudioContext({ sampleRate: STREAM_SAMPLE_RATE });
    this.context = context;
    this.source = context.createMediaStreamSource(this.options.stream);

    const processor = context.createScriptProcessor(2048, 1, 1);
    this.processor = processor;
    processor.onaudioprocess = (event) => {
      if (this.stopping) return;
      // Raw PCM frames are sent on the interval, not per callback, so the
      // protocol keeps to ~50 ms chunks and the queue stays bounded here.
      this.pending.push(floatToPcm16(event.inputBuffer.getChannelData(0)).buffer as ArrayBuffer);
    };

    this.source.connect(processor);
    // The processor only runs while connected to a destination; it outputs silence.
    const mute = context.createGain();
    mute.gain.value = 0;
    processor.connect(mute);
    mute.connect(context.destination);

    this.socket!.onmessage = (message) => {
      if (typeof message.data !== "string") return;
      try {
        const parsed = JSON.parse(message.data) as unknown;
        this.book.apply(parsed) && this.options.onTranscript(this.book.text());
      } catch {
        // A malformed frame is skipped; the next one carries the transcript.
      }
    };

    this.startedAt = Date.now();
    this.sendTimer = setInterval(() => this.flush(), SEND_INTERVAL_MS);
  }

  private flush() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    // No explicit cap: a 10-second recording at 16 kHz mono produces about
    // 200 chunks; each is dropped after the socket reopens or the session ends.
    for (const chunk of this.pending.splice(0)) this.socket.send(chunk);
    if (this.startedAt === 0) this.startedAt = Date.now();
  }

  private cleanup() {
    this.stopping = true;
    if (this.sendTimer) {
      clearInterval(this.sendTimer);
      this.sendTimer = null;
    }
    this.processor?.disconnect();
    this.processor = null;
    this.source?.disconnect();
    this.source = null;
    if (this.context && this.context.state !== "closed") {
      void this.context.close().catch(() => undefined);
    }
    this.context = null;

    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        // Let the service finish the last turn per the v3 protocol, then close.
        socket.send(JSON.stringify({ type: "Terminate" }));
      } catch {
        // The socket may already be closing.
      }
      socket.close();
    } else if (socket) {
      socket.close();
    }
  }

  /** Stops streaming and closes the connection; safe to call more than once. */
  stop() {
    this.cleanup();
  }

  get isActive() {
    return !this.stopping && this.socket?.readyState === WebSocket.OPEN;
  }
}
