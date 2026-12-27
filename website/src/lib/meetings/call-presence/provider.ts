import { createHmac, timingSafeEqual } from "node:crypto";
import { createServerLogger } from "@/lib/server-logger";
import type { CallBotProviderId, CallSessionStatus } from "./types";

const log = createServerLogger("MeetingBotProvider");

export type JoinCallInput = {
  sessionId: string;
  meetingUrl: string;
  botDisplayName: string;
  webhookUrl: string;
  avatarUrl?: string;
  announceInChat?: boolean;
};

export type JoinCallResult = {
  provider: CallBotProviderId;
  providerBotId: string;
  status: CallSessionStatus;
};

export type ProviderBotStatus = {
  status: CallSessionStatus;
  rawState?: string;
};

export interface MeetingBotProvider {
  readonly id: Exclude<CallBotProviderId, "background_only">;
  joinCall(input: JoinCallInput): Promise<JoinCallResult>;
  leaveCall(providerBotId: string): Promise<void>;
  speakAudio(providerBotId: string, mp3Base64: string): Promise<void>;
  sendChatMessage(providerBotId: string, text: string): Promise<void>;
  getStatus(providerBotId: string): Promise<ProviderBotStatus>;
}

export type BotProviderCapabilities = {
  configured: boolean;
  activeProvider: CallBotProviderId;
  availableProviders: Array<Exclude<CallBotProviderId, "background_only">>;
  ttsConfigured: boolean;
};

function mapRemoteStatus(raw: string | undefined): CallSessionStatus {
  const state = (raw || "").toLowerCase();
  if (state.includes("wait")) return "in_waiting_room";
  if (state.includes("join") || state.includes("launch") || state.includes("ready")) return "joining";
  if (state.includes("in_call") || state.includes("recording") || state.includes("joined")) return "in_call";
  if (state.includes("leav")) return "leaving";
  if (state.includes("done") || state.includes("end") || state.includes("complete")) return "ended";
  if (state.includes("fail") || state.includes("error") || state.includes("fatal")) return "failed";
  return "joining";
}

/**
 * Open-source self-hosted Attendee (https://github.com/attendee-labs/attendee)
 * adapter. Ideal for cost-efficient deployment on Rearvy's VM.
 */
class AttendeeMeetingBotProvider implements MeetingBotProvider {
  readonly id = "attendee" as const;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string
  ) {}

  private headers() {
    return {
      Authorization: `Token ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  async joinCall(input: JoinCallInput): Promise<JoinCallResult> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bots`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        meeting_url: input.meetingUrl,
        bot_name: input.botDisplayName,
        bot_image: input.avatarUrl ? { type: "url", url: input.avatarUrl } : undefined,
        webhooks: input.webhookUrl
          ? [
              {
                url: input.webhookUrl,
                triggers: ["bot.state_change", "transcript.update"],
              },
            ]
          : undefined,
        automatic_leave_settings: {
          waiting_room_timeout_seconds: 600,
          silence_timeout_seconds: 600,
          only_participant_in_meeting_timeout_seconds: 120,
        },
        metadata: { rearvySessionId: input.sessionId },
      }),
      signal: AbortSignal.timeout(20_000),
    });

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof data.id !== "string") {
      throw new Error(
        typeof data.detail === "string"
          ? data.detail
          : `Attendee failed to join call (${response.status}).`
      );
    }

    if (input.announceInChat) {
      void this.sendChatMessage(
        data.id,
        `${input.botDisplayName} has joined to help take notes and assist when called on.`
      ).catch(() => undefined);
    }

    return {
      provider: this.id,
      providerBotId: data.id,
      status: mapRemoteStatus(typeof data.state === "string" ? data.state : "joining"),
    };
  }

  async leaveCall(providerBotId: string): Promise<void> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bots/${encodeURIComponent(providerBotId)}/leave`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok && response.status !== 404) {
      log.warn("Attendee leaveCall returned non-OK status", { status: response.status });
    }
  }

  async speakAudio(providerBotId: string, mp3Base64: string): Promise<void> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bots/${encodeURIComponent(providerBotId)}/output_audio`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        type: "audio/mp3",
        data: mp3Base64,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Attendee output_audio failed (${response.status}): ${text.slice(0, 180)}`);
    }
  }

  async sendChatMessage(providerBotId: string, text: string): Promise<void> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bots/${encodeURIComponent(providerBotId)}/send_chat_message`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({ message: text.slice(0, 1500) }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Attendee chat message failed (${response.status}): ${errText.slice(0, 180)}`);
    }
  }

  async getStatus(providerBotId: string): Promise<ProviderBotStatus> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bots/${encodeURIComponent(providerBotId)}`;
    const response = await fetch(endpoint, {
      headers: this.headers(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const rawState = typeof data.state === "string" ? data.state : undefined;
    return { status: mapRemoteStatus(rawState), rawState };
  }
}

/**
 * Managed Recall.ai v1 adapter for zero-ops Google Meet, Zoom, and Teams bots.
 */
class RecallMeetingBotProvider implements MeetingBotProvider {
  readonly id = "recall" as const;

  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string
  ) {}

  private headers() {
    return {
      Authorization: `Token ${this.apiKey}`,
      "Content-Type": "application/json",
    };
  }

  async joinCall(input: JoinCallInput): Promise<JoinCallResult> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bot/`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        meeting_url: input.meetingUrl,
        bot_name: input.botDisplayName,
        chat: input.announceInChat
          ? {
              on_bot_join: {
                send_to: "everyone",
                message: `${input.botDisplayName} joined to assist with notes and live answers when addressed.`,
              },
            }
          : undefined,
        automatic_leave: {
          waiting_room_timeout: 600,
          noone_joined_timeout: 300,
          everyone_left_timeout: 120,
        },
        recording_config: input.webhookUrl
          ? {
              transcript: { provider: { meeting_captions: {} } },
              realtime_endpoints: [
                {
                  type: "webhook",
                  url: input.webhookUrl,
                  events: ["transcript.data", "bot.status_change"],
                },
              ],
            }
          : undefined,
        metadata: { rearvySessionId: input.sessionId },
      }),
      signal: AbortSignal.timeout(20_000),
    });

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok || typeof data.id !== "string") {
      throw new Error(
        typeof data.detail === "string"
          ? data.detail
          : `Recall.ai failed to join call (${response.status}).`
      );
    }

    return {
      provider: this.id,
      providerBotId: data.id,
      status: "joining",
    };
  }

  async leaveCall(providerBotId: string): Promise<void> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bot/${encodeURIComponent(providerBotId)}/leave_call/`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok && response.status !== 404) {
      log.warn("Recall leaveCall returned non-OK status", { status: response.status });
    }
  }

  async speakAudio(providerBotId: string, mp3Base64: string): Promise<void> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bot/${encodeURIComponent(providerBotId)}/output_audio/`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        kind: "mp3",
        b64_data: mp3Base64,
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`Recall output_audio failed (${response.status}): ${text.slice(0, 180)}`);
    }
  }

  async sendChatMessage(providerBotId: string, text: string): Promise<void> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bot/${encodeURIComponent(providerBotId)}/send_chat_message/`;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify({
        message: text.slice(0, 1500),
        to: "everyone",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`Recall chat message failed (${response.status}): ${errText.slice(0, 180)}`);
    }
  }

  async getStatus(providerBotId: string): Promise<ProviderBotStatus> {
    const endpoint = `${this.baseUrl.replace(/\/+$/, "")}/api/v1/bot/${encodeURIComponent(providerBotId)}/`;
    const response = await fetch(endpoint, {
      headers: this.headers(),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    const changes = Array.isArray(data.status_changes) ? data.status_changes : [];
    const latest = changes[changes.length - 1] as Record<string, unknown> | undefined;
    const rawState = typeof latest?.code === "string" ? latest.code : undefined;
    return { status: mapRemoteStatus(rawState), rawState };
  }
}

export function getMeetingBotCapabilities(): BotProviderCapabilities {
  const attendeeReady = Boolean(
    process.env.ATTENDEE_API_URL?.trim() && process.env.ATTENDEE_API_KEY?.trim()
  );
  const recallReady = Boolean(process.env.RECALL_API_KEY?.trim());
  const available: Array<Exclude<CallBotProviderId, "background_only">> = [];
  if (attendeeReady) available.push("attendee");
  if (recallReady) available.push("recall");

  const preferred = process.env.MEETING_BOT_PROVIDER?.trim().toLowerCase();
  let activeProvider: CallBotProviderId = "background_only";
  if (preferred === "attendee" && attendeeReady) activeProvider = "attendee";
  else if (preferred === "recall" && recallReady) activeProvider = "recall";
  else if (attendeeReady) activeProvider = "attendee";
  else if (recallReady) activeProvider = "recall";

  const ttsConfigured = Boolean(
    process.env.OPENAI_API_KEY?.trim() || process.env.ELEVENLABS_API_KEY?.trim()
  );

  return {
    configured: available.length > 0,
    activeProvider,
    availableProviders: available,
    ttsConfigured,
  };
}

export function resolveMeetingBotProvider(
  explicit?: CallBotProviderId
): MeetingBotProvider | null {
  const caps = getMeetingBotCapabilities();
  const chosen = explicit && explicit !== "background_only" ? explicit : caps.activeProvider;

  if (chosen === "attendee") {
    const baseUrl = process.env.ATTENDEE_API_URL?.trim();
    const apiKey = process.env.ATTENDEE_API_KEY?.trim();
    if (baseUrl && apiKey) return new AttendeeMeetingBotProvider(baseUrl, apiKey);
  }

  if (chosen === "recall") {
    const apiKey = process.env.RECALL_API_KEY?.trim();
    const region = process.env.RECALL_REGION?.trim() || "us-west-2";
    const baseUrl = process.env.RECALL_API_URL?.trim() || `https://${region}.recall.ai`;
    if (apiKey) return new RecallMeetingBotProvider(baseUrl, apiKey);
  }

  return null;
}

/**
 * Verifies provider webhook HMAC-SHA256 signature using constant-time comparison.
 */
export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string | undefined
): boolean {
  if (!secret || !secret.trim()) return false;
  if (!signatureHeader || !signatureHeader.trim()) return false;
  const cleanedSig = signatureHeader.trim().replace(/^sha256=/i, "");
  const expected = createHmac("sha256", secret.trim()).update(rawBody, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(cleanedSig, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Synthesizes natural MP3 speech for Maria (Rearvy) to play into a live call.
 * Supports ElevenLabs (if ELEVENLABS_API_KEY is set) and OpenAI TTS (if OPENAI_API_KEY is set).
 */
export async function synthesizeMariaSpeechMp3Base64(text: string): Promise<string | null> {
  const spoken = text.trim().slice(0, 1200);
  if (!spoken) return null;

  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
  if (elevenKey) {
    const voiceId = process.env.MARIA_ELEVENLABS_VOICE_ID?.trim() || "21m00Tcm4TlvDq8ikWAM";
    try {
      const res = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: "POST",
          headers: {
            "xi-api-key": elevenKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: spoken,
            model_id: "eleven_turbo_v2_5",
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0) return buf.toString("base64");
      }
    } catch (error) {
      log.warn("ElevenLabs TTS failed, checking fallback:", error);
    }
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey) {
    try {
      const res = await fetch("https://api.openai.com/v1/audio/speech", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          voice: process.env.MARIA_OPENAI_VOICE?.trim() || "nova",
          input: spoken,
          response_format: "mp3",
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 0) return buf.toString("base64");
      }
    } catch (error) {
      log.warn("OpenAI TTS failed:", error);
    }
  }

  return null;
}
