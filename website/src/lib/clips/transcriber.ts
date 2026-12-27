import "server-only";

import { readFile, stat } from "fs/promises";

import { createServerLogger } from "@/lib/server-logger";
import type { ClipProgressReporter } from "./downloader";
import type { ClipTranscriptSegment, ClipWordToken } from "./types";

const log = createServerLogger("ClipTranscriber");

const ASSEMBLYAI_BASE = "https://api.assemblyai.com/v2";
const POLL_INTERVAL_MS = 3000;
const MAX_POLL_ATTEMPTS = 400; // ~20 minutes

export interface ClipTranscriptResult {
  segments: ClipTranscriptSegment[];
  provider: "assemblyai" | "nvidia-whisper";
  language: string;
  wordCount: number;
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface AssemblyWord {
  text: string;
  start: number;
  end: number;
  speaker?: string | null;
}

interface AssemblySentence {
  text: string;
  start: number;
  end: number;
  speaker?: string | null;
  words?: AssemblyWord[];
}

async function uploadToAssemblyAI(
  apiKey: string,
  audioPath: string,
  onProgress?: ClipProgressReporter
): Promise<string> {
  const info = await stat(audioPath);
  onProgress?.(
    12,
    `Uploading ${(info.size / (1024 * 1024)).toFixed(1)} MB of audio for transcription…`
  );

  const buffer = await readFile(audioPath);
  const response = await fetch(`${ASSEMBLYAI_BASE}/upload`, {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/octet-stream",
    },
    body: new Uint8Array(buffer),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `AssemblyAI upload failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
    );
  }

  const data = (await response.json()) as { upload_url?: string };
  if (!data.upload_url) {
    throw new Error("AssemblyAI upload returned no URL.");
  }

  return data.upload_url;
}

function toSeconds(ms: number): number {
  return Number((ms / 1000).toFixed(3));
}

function buildSegmentsFromSentences(
  sentences: AssemblySentence[],
  allWords: AssemblyWord[]
): ClipTranscriptSegment[] {
  const wordsInRange = (startMs: number, endMs: number): ClipWordToken[] =>
    allWords
      .filter((word) => word.start >= startMs && word.end <= endMs)
      .map((word) => ({
        word: word.text,
        start: toSeconds(word.start),
        end: toSeconds(word.end),
      }));

  return sentences.map((sentence, index) => {
    const words =
      sentence.words && sentence.words.length > 0
        ? sentence.words.map((word) => ({
            word: word.text,
            start: toSeconds(word.start),
            end: toSeconds(word.end),
          }))
        : wordsInRange(sentence.start, sentence.end);

    return {
      id: index + 1,
      start: toSeconds(sentence.start),
      end: toSeconds(sentence.end),
      text: sentence.text.trim(),
      words,
      speaker: sentence.speaker ?? undefined,
    };
  });
}

/** Fallback grouping when the sentences endpoint is unavailable. */
function buildSegmentsFromWords(words: AssemblyWord[]): ClipTranscriptSegment[] {
  const segments: ClipTranscriptSegment[] = [];
  let current: AssemblyWord[] = [];

  const flush = () => {
    if (current.length === 0) return;
    segments.push({
      id: segments.length + 1,
      start: toSeconds(current[0].start),
      end: toSeconds(current[current.length - 1].end),
      text: current.map((word) => word.text).join(" "),
      words: current.map((word) => ({
        word: word.text,
        start: toSeconds(word.start),
        end: toSeconds(word.end),
      })),
      speaker: current[0].speaker ?? undefined,
    });
    current = [];
  };

  for (const word of words) {
    const speakerChanged =
      current.length > 0 && (current[0].speaker ?? null) !== (word.speaker ?? null);
    if (speakerChanged) {
      flush();
    }

    current.push(word);

    const endsSentence = /[.!?]$/.test(word.text);
    const tooLong = current.length >= 30;
    if (endsSentence || tooLong) {
      flush();
    }
  }

  flush();
  return segments;
}

async function transcribeWithAssemblyAI(
  apiKey: string,
  audioPath: string,
  language: string,
  onProgress?: ClipProgressReporter,
  signal?: AbortSignal
): Promise<ClipTranscriptResult> {
  const uploadUrl = await uploadToAssemblyAI(apiKey, audioPath, onProgress);

  onProgress?.(28, "Submitting transcription job…");

  const createResponse = await fetch(`${ASSEMBLYAI_BASE}/transcript`, {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      audio_url: uploadUrl,
      // Speaker labels are what let the highlight ranker avoid cutting mid-exchange.
      speaker_labels: true,
      punctuate: true,
      format_text: true,
      ...(language && language !== "auto"
        ? { language_code: language.toLowerCase().slice(0, 2) }
        : { language_detection: true }),
    }),
    signal,
  });

  if (!createResponse.ok) {
    const detail = await createResponse.text().catch(() => "");
    throw new Error(
      `AssemblyAI transcription request failed (${createResponse.status})${
        detail ? `: ${detail.slice(0, 200)}` : ""
      }`
    );
  }

  const created = (await createResponse.json()) as { id: string };

  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) {
      throw new Error("Transcription cancelled");
    }

    await wait(POLL_INTERVAL_MS);

    const pollResponse = await fetch(`${ASSEMBLYAI_BASE}/transcript/${created.id}`, {
      headers: { Authorization: apiKey },
      signal,
    });

    if (!pollResponse.ok) {
      throw new Error(`AssemblyAI poll failed (${pollResponse.status}).`);
    }

    const poll = (await pollResponse.json()) as {
      status: string;
      error?: string;
      language_code?: string;
      words?: AssemblyWord[];
    };

    if (poll.status === "error") {
      throw new Error(`AssemblyAI transcription error: ${poll.error || "unknown"}`);
    }

    if (poll.status === "completed") {
      const words = poll.words ?? [];
      onProgress?.(85, `Transcribed ${words.length} words with timings.`);

      let segments: ClipTranscriptSegment[] = [];
      try {
        const sentencesResponse = await fetch(
          `${ASSEMBLYAI_BASE}/transcript/${created.id}/sentences`,
          { headers: { Authorization: apiKey }, signal }
        );
        if (sentencesResponse.ok) {
          const payload = (await sentencesResponse.json()) as {
            sentences?: AssemblySentence[];
          };
          if (payload.sentences && payload.sentences.length > 0) {
            segments = buildSegmentsFromSentences(payload.sentences, words);
          }
        }
      } catch (error) {
        log.warn("AssemblyAI sentences endpoint failed, grouping words instead", error);
      }

      if (segments.length === 0) {
        segments = buildSegmentsFromWords(words);
      }

      if (segments.length === 0) {
        throw new Error(
          "The transcription came back empty — this video may have no spoken audio."
        );
      }

      return {
        segments,
        provider: "assemblyai",
        language: poll.language_code || language,
        wordCount: words.length,
      };
    }

    // queued / processing — creep the bar forward so it never looks stalled.
    const creep = Math.min(80, 30 + attempt * 2);
    onProgress?.(creep, `Transcribing… (${poll.status})`);
  }

  throw new Error("AssemblyAI transcription timed out.");
}

interface WhisperVerboseResponse {
  language?: string;
  words?: Array<{ word: string; start: number; end: number }>;
  segments?: Array<{ start: number; end: number; text: string }>;
}

async function transcribeWithNvidiaWhisper(
  apiKey: string,
  audioPath: string,
  language: string,
  onProgress?: ClipProgressReporter,
  signal?: AbortSignal
): Promise<ClipTranscriptResult> {
  onProgress?.(30, "Transcribing with NVIDIA Whisper…");

  const buffer = await readFile(audioPath);
  const formData = new FormData();
  formData.append(
    "file",
    new Blob([new Uint8Array(buffer)], { type: "audio/mp4" }),
    "audio.m4a"
  );
  formData.append("model", "nvidia/whisper-large-v3");
  formData.append("response_format", "verbose_json");
  formData.append("timestamp_granularities[]", "word");
  formData.append("timestamp_granularities[]", "segment");
  if (language && language !== "auto") {
    formData.append("language", language.toLowerCase().slice(0, 2));
  }

  const response = await fetch(
    "https://integrate.api.nvidia.com/v1/audio/transcriptions",
    {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
      signal,
    }
  );

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(
      `NVIDIA Whisper failed (${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`
    );
  }

  const data = (await response.json()) as WhisperVerboseResponse;
  const words: ClipWordToken[] = (data.words ?? []).map((word) => ({
    word: word.word,
    start: Number(word.start.toFixed(3)),
    end: Number(word.end.toFixed(3)),
  }));

  const segments: ClipTranscriptSegment[] = (data.segments ?? []).map((segment, index) => {
    const start = Number(segment.start.toFixed(3));
    const end = Number(segment.end.toFixed(3));
    const segmentWords = words.filter((word) => word.start >= start && word.end <= end);

    return {
      id: index + 1,
      start,
      end,
      text: segment.text.trim(),
      words: segmentWords.length > 0 ? segmentWords : synthesizeWords(segment.text, start, end),
    };
  });

  if (segments.length === 0) {
    throw new Error("NVIDIA Whisper returned no transcript segments.");
  }

  onProgress?.(85, `Transcribed ${words.length} words with timings.`);

  return {
    segments,
    provider: "nvidia-whisper",
    language: data.language || language,
    wordCount: words.length,
  };
}

/** Even spacing is a poor man's alignment, but it keeps captions on screen. */
function synthesizeWords(text: string, start: number, end: number): ClipWordToken[] {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const duration = Math.max(0.4, end - start);
  const per = duration / tokens.length;

  return tokens.map((token, index) => ({
    word: token,
    start: Number((start + index * per).toFixed(3)),
    end: Number((start + (index + 1) * per).toFixed(3)),
  }));
}

export async function transcribeClipSource(params: {
  audioPath: string;
  language: string;
  onProgress?: ClipProgressReporter;
  signal?: AbortSignal;
}): Promise<ClipTranscriptResult> {
  const { audioPath, language, onProgress, signal } = params;

  const assemblyKey = process.env.ASSEMBLYAI_API_KEY?.trim();
  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim();

  if (assemblyKey) {
    try {
      return await transcribeWithAssemblyAI(
        assemblyKey,
        audioPath,
        language,
        onProgress,
        signal
      );
    } catch (error) {
      if (signal?.aborted) throw error;
      log.warn("AssemblyAI transcription failed, trying NVIDIA Whisper", error);
      if (!nvidiaKey) {
        throw error;
      }
      onProgress?.(30, "Primary transcription failed — falling back to NVIDIA Whisper…");
    }
  }

  if (nvidiaKey) {
    return transcribeWithNvidiaWhisper(nvidiaKey, audioPath, language, onProgress, signal);
  }

  throw new Error(
    "No transcription provider is configured. Set ASSEMBLYAI_API_KEY (recommended) or NVIDIA_API_KEY."
  );
}
