import { createHmac, timingSafeEqual } from "node:crypto";
import { Webhook } from "standardwebhooks";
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

export function mapCallStatus(raw: string | undefined): CallSessionStatus | null {
  const state = (raw || "").toLowerCase();
  if (state.startsWith("bot.")) {
    switch (state) {
      case "bot.joining_call": return "joining";
      case "bot.in_waiting_room": return "in_waiting_room";
      case "bot.in_call_recording":
      case "bot.in_call_not_recording": return "in_call";
      case "bot.call_ended": return "leaving"; // Wait for bot.done before summarizing.
      case "bot.done": return "ended";
      case "bot.fatal": return "failed";
      default: return null;
    }
  }
  if (state.includes("fail") || state.includes("error") || state.includes("fatal")) return "failed";
  if (state.includes("wait")) return "in_waiting_room";
  if (state === "joined") return "in_call";
  if (state.includes("join") || state.includes("launch") || state.includes("ready")) return "joining";
  if (state.includes("in_call") || state.includes("recording") || state.includes("joined")) return "in_call";
  if (state.includes("leav")) return "leaving";
  if (state.includes("done") || state.includes("end") || state.includes("complete")) return "ended";
  return null;
}

function mapRemoteStatus(raw: string | undefined): CallSessionStatus {
  return mapCallStatus(raw) ?? "joining";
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
  // Recall requires audio at creation for later output_audio calls. Start silently
  // so Maria only speaks when asked (80 ms of 16 kHz mono silence, MP3).
  private static readonly silentMp3 =
    "//MoxAAAAANIAAAAAExBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy4xMDBVVVVVVVVVVVVV//MoxDsAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MoxHYAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MoxLEAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//MoxMQAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV";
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
          everyone_left_timeout: { timeout: 120, activate_after: 0 },
        },
        automatic_audio_output: {
          in_call_recording: {
            data: { kind: "mp3", b64_data: RecallMeetingBotProvider.silentMp3 },
          },
        },
        recording_config: input.webhookUrl
          ? {
              transcript: { provider: { meeting_captions: {} } },
              realtime_endpoints: [
                {
                  type: "webhook",
                  url: input.webhookUrl,
                  events: ["transcript.data"],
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
  secret: string | undefined,
  headers?: Headers
): boolean {
  if (!secret || !secret.trim()) return false;
  const key = secret.trim();
  if (key.startsWith("whsec_")) {
    if (!headers) return false;
    const prefix = headers.has("webhook-id") ? "webhook" : "svix";
    try {
      new Webhook(key).verify(rawBody, {
        "webhook-id": headers.get(`${prefix}-id`) ?? "",
        "webhook-timestamp": headers.get(`${prefix}-timestamp`) ?? "",
        "webhook-signature": headers.get(`${prefix}-signature`) ?? "",
      });
      return true;
    } catch {
      return false;
    }
  }
  if (!signatureHeader || !signatureHeader.trim()) return false;
  const cleanedSig = signatureHeader.trim().replace(/^sha256=/i, "");
  const expected = createHmac("sha256", secret.trim()).update(rawBody, "utf8").digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(cleanedSig, "utf8");
  if (expectedBuf.length !== providedBuf.length) return false;
  return timingSafeEqual(expectedBuf, providedBuf);
}

export { synthesizeMariaSpeechMp3Base64 } from "@/lib/voice/speech-synthesis";
