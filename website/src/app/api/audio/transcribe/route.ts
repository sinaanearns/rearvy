import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { transcribeWithWhisper } from "@/lib/audio/whisper-client";

const log = createServerLogger("AudioTranscribeRoute");

export const runtime = "nodejs";

// Max audio file size: 25 MB (Whisper limit)
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export async function POST(request: NextRequest) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;

    const contentType = request.headers.get("content-type") ?? "";
    if (!contentType.startsWith("multipart/form-data") && !contentType.startsWith("audio/")) {
      return NextResponse.json(
        { error: "Expected multipart/form-data or audio/* content type" },
        { status: 415 }
      );
    }

    let audioBuffer: ArrayBuffer;
    let fileName = "audio.wav";

    if (contentType.startsWith("multipart/form-data")) {
      const formData = await request.formData();
      const file = formData.get("file");
      if (!file || typeof file === "string") {
        return NextResponse.json({ error: "No audio file in request" }, { status: 400 });
      }
      audioBuffer = await file.arrayBuffer();
      fileName = (file as File).name ?? "audio.wav";
    } else {
      // Raw audio body
      audioBuffer = await request.arrayBuffer();
    }

    if (audioBuffer.byteLength === 0) {
      return NextResponse.json({ error: "Audio buffer is empty" }, { status: 400 });
    }

    if (audioBuffer.byteLength > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { error: `Audio file exceeds maximum size of ${MAX_AUDIO_BYTES / 1024 / 1024} MB` },
        { status: 413 }
      );
    }

    log.info(`Transcription request from user ${user!.uid}, ${audioBuffer.byteLength} bytes`);

    // Short WAV recordings can use AssemblyAI Sync STT without upload/polling.
    // Keep the existing async API for formats such as WebM.
    const assemblyAiApiKey = process.env.ASSEMBLYAI_API_KEY;

    if (assemblyAiApiKey) {
      try {
        const result = isRiffWave(audioBuffer)
          ? await transcribeWithAssemblyAISync(audioBuffer, assemblyAiApiKey)
          : await transcribeWithAssemblyAIAsync(audioBuffer, assemblyAiApiKey);
        return NextResponse.json({ text: result.text, provider: "assemblyai" });
      } catch (aaiErr) {
        log.warn("AssemblyAI transcription failed, falling back to Whisper:", aaiErr);
      }
    }

    const result = await transcribeWithWhisper(audioBuffer, fileName);
    return NextResponse.json({ text: result.text, provider: "whisper", duration: result.duration });
  } catch (err) {
    log.error("Transcription error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Transcription failed" },
      { status: 500 }
    );
  }
}

/**
 * Sync STT only accepts WAV or raw PCM, so route by the actual file header
 * instead of trusting a filename or multipart MIME type.
 */
function isRiffWave(audioBuffer: ArrayBuffer): boolean {
  if (audioBuffer.byteLength < 12) return false;
  const bytes = new Uint8Array(audioBuffer);
  return (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  );
}

/** One request for Rearvy's short, PCM WAV voice recordings. */
async function transcribeWithAssemblyAISync(
  audioBuffer: ArrayBuffer,
  apiKey: string
): Promise<{ text: string }> {
  const formData = new FormData();
  formData.append("audio", new Blob([audioBuffer], { type: "audio/wav" }), "rearvy-voice.wav");

  const response = await fetch("https://sync.assemblyai.com/v1/transcribe", {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "X-AAI-Model": "universal-3-5-pro",
    },
    body: formData,
    signal: AbortSignal.timeout(35_000),
  });
  if (!response.ok) {
    throw new Error(`AssemblyAI Sync transcription failed: ${response.status}`);
  }

  const result: unknown = await response.json();
  if (!result || typeof result !== "object" || !("text" in result) || typeof result.text !== "string") {
    throw new Error("AssemblyAI Sync transcription returned an invalid response");
  }

  if ("session_id" in result && typeof result.session_id === "string") {
    log.info("AssemblyAI Sync transcription completed", { sessionId: result.session_id });
  }
  return { text: result.text };
}

/**
 * Transcribes non-WAV audio using AssemblyAI's upload, submit, and poll flow.
 * @see https://www.assemblyai.com/docs/getting-started/transcribe-an-audio-file
 */
async function transcribeWithAssemblyAIAsync(
  audioBuffer: ArrayBuffer,
  apiKey: string
): Promise<{ text: string }> {
  // Step 1: Upload the audio file
  const uploadRes = await fetch("https://api.assemblyai.com/v2/upload", {
    method: "POST",
    headers: {
      authorization: apiKey,
      "content-type": "application/octet-stream",
    },
    body: audioBuffer,
  });

  if (!uploadRes.ok) {
    throw new Error(`AssemblyAI upload failed: ${uploadRes.status}`);
  }

  const { upload_url } = await uploadRes.json();

  // Step 2: Request transcription
  const transcriptRes = await fetch("https://api.assemblyai.com/v2/transcript", {
    method: "POST",
    headers: {
      authorization: apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify({ audio_url: upload_url }),
  });

  if (!transcriptRes.ok) {
    throw new Error(`AssemblyAI transcription request failed: ${transcriptRes.status}`);
  }

  const { id } = await transcriptRes.json();

  // Step 3: Poll for completion (max 60s)
  let consecutiveErrors = 0;
  for (let i = 0; i < 60; i++) {
    await new Promise((res) => setTimeout(res, 1000));
    const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${id}`, {
      headers: { authorization: apiKey },
    });

    if (!pollRes.ok) {
      consecutiveErrors++;
      log.warn(`AssemblyAI polling failed with status ${pollRes.status} (consecutive: ${consecutiveErrors})`);
      if (pollRes.status === 401 || pollRes.status === 403) {
        throw new Error(`AssemblyAI credentials invalid: ${pollRes.status}`);
      }
      if (consecutiveErrors >= 5) {
        throw new Error(`AssemblyAI polling failed repeatedly with status ${pollRes.status}`);
      }
      continue;
    }

    consecutiveErrors = 0;
    const data = await pollRes.json();
    if (data.status === "completed") {
      return { text: data.text ?? "" };
    }
    if (data.status === "error") {
      throw new Error(`AssemblyAI transcription error: ${data.error}`);
    }
  }

  throw new Error("AssemblyAI transcription timed out after 60 seconds");
}
