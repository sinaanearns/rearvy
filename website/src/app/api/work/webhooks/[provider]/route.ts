import { after, NextResponse, type NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { enqueueAgentEvent } from "@/lib/agent-events/store";
import { COLLECTIONS, type WorkChannelProvider } from "@/lib/firebase/schema";
import {
  getChannelAdapter,
  getProviderEnvCredentials,
  hasProviderWebhookVerification,
  parseInboundWebhookPayload,
  persistInboundChannelMessages,
  resolveInboundChannelUserId,
  resolveWebhookVerification,
} from "@/lib/work/channels";
import {
  announceLinkedChannels,
  consumeLinkCodes,
  processLinkedChannelMessages,
} from "@/lib/work/agent/agent-channel-service";

export const runtime = "nodejs";
// A reply from a linked owner is produced after the webhook is acknowledged.
export const maxDuration = 300;

const PROVIDERS: WorkChannelProvider[] = [
  "telegram",
  "discord",
  "slack",
  "whatsapp",
  "wechat",
  "dingtalk",
  "lark",
  "email",
];

function providerFromString(value: string): WorkChannelProvider | null {
  return PROVIDERS.includes(value as WorkChannelProvider)
    ? (value as WorkChannelProvider)
    : null;
}

async function resolveUserForInbound(provider: WorkChannelProvider, channelId: string | null) {
  const snapshot = await adminDb
    .collection(COLLECTIONS.WORK_CHANNEL_CONNECTIONS)
    .where("provider", "==", provider)
    .get();
  const connections = snapshot.docs.map((doc) => {
    const data = doc.data();
    return {
      user_id: typeof data.user_id === "string" ? data.user_id : undefined,
      status: typeof data.status === "string" ? data.status : undefined,
      external_channel_id:
        typeof data.external_channel_id === "string"
          ? data.external_channel_id
          : null,
    };
  });
  return resolveInboundChannelUserId(connections, channelId);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider: providerParam } = await params;
  const provider = providerFromString(providerParam);
  if (!provider) {
    return NextResponse.json({ error: "Unsupported webhook provider." }, { status: 404 });
  }

  const { searchParams } = new URL(request.url);
  if (provider === "whatsapp") {
    const credentials = getProviderEnvCredentials("whatsapp");
    const mode = searchParams.get("hub.mode");
    const token = searchParams.get("hub.verify_token");
    const challenge = searchParams.get("hub.challenge") || "";
    if (mode === "subscribe" && token && token === credentials.verifyToken) {
      return new NextResponse(challenge, { status: 200 });
    }
    return NextResponse.json({ error: "Unauthorized webhook verification." }, { status: 401 });
  }

  return NextResponse.json({ ok: true, provider });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider: providerParam } = await params;
  const provider = providerFromString(providerParam);
  if (!provider) {
    return NextResponse.json({ error: "Unsupported webhook provider." }, { status: 404 });
  }

  const raw = await request.text();
  const payload = parseInboundWebhookPayload(raw);
  if (!payload) {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }

  const adapter = getChannelAdapter(provider);
  const credentials = getProviderEnvCredentials(provider);
  if (!hasProviderWebhookVerification(provider, credentials)) {
    return NextResponse.json(
      { error: "Webhook verification is not configured for this provider." },
      { status: 503 }
    );
  }

  const verified = resolveWebhookVerification(provider, raw, request.headers, credentials, payload);
  if (!verified) {
    return NextResponse.json({ error: "Invalid webhook signature." }, { status: 401 });
  }

  if (provider === "slack" && typeof payload.challenge === "string") {
    return NextResponse.json({ challenge: payload.challenge });
  }
  if (provider === "discord" && payload.type === 1) {
    return NextResponse.json({ type: 1 });
  }
  if (provider === "lark" && typeof payload.challenge === "string") {
    return NextResponse.json({ challenge: payload.challenge });
  }

  // A message carrying a valid one-time code links its sender to their agent and is
  // consumed here; the code is never stored or treated as an instruction.
  const { remaining: normalized, linked } = await consumeLinkCodes(
    adminDb,
    provider,
    adapter.normalizeInbound(payload, request.headers)
  );
  if (linked.length > 0) after(() => announceLinkedChannels(adminDb, linked));
  if (normalized.length === 0) {
    return NextResponse.json({ ok: true, stored: 0, linked: linked.length });
  }
  // Messages from an account the owner linked are answered as messages to their agent.
  // Everyone else's are only recorded, exactly as before.
  after(() => processLinkedChannelMessages(adminDb, provider, normalized));
  const channelId = normalized.find((message) => message.externalChannelId)?.externalChannelId || null;
  const userId = await resolveUserForInbound(provider, channelId);
  if (!userId) {
    return NextResponse.json({
      ok: true,
      stored: 0,
      note: "No Rearvy channel connection matched this webhook.",
    });
  }

  const messages = await persistInboundChannelMessages(adminDb, userId, provider, normalized);
  for (const message of messages) {
    const event = await enqueueAgentEvent(adminDb, {
      userId,
      type: "webhook",
      source: "webhook",
      payload: {
        provider,
        channelMessageId: message.id,
        text: message.text,
        externalChannelId: message.external_channel_id,
      },
      dedupeKey: `channel:${provider}:${message.external_message_id || message.id}`,
      priority: 5,
      maxAttempts: 3,
    });
    await adminDb.collection(COLLECTIONS.WORK_CHANNEL_MESSAGES).doc(message.id).set(
      {
        agent_event_id: event.eventId,
        updated_at: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  return NextResponse.json({ ok: true, stored: messages.length });
}
