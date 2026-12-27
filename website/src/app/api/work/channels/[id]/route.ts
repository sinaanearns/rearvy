import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { readJsonRecord } from "@/lib/api/request-body";
import { checkChatRateLimit } from "@/lib/chat/rate-limit";
import { deleteChannelConnection, getChannelConnection } from "@/lib/work/channels";
import { canChatWithAgent } from "@/lib/work/agent/agent-chat-providers";
import {
  AgentChannelLinkError,
  createChannelLinkCode,
  LINK_CODE_TTL_MS,
  unlinkChannel,
} from "@/lib/work/agent/agent-channel-link";

export const runtime = "nodejs";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  const connection = await getChannelConnection(adminDb, auth.user.uid, id);
  if (!connection) {
    return NextResponse.json({ error: "Channel connection not found." }, { status: 404 });
  }
  return NextResponse.json({ connection });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const { id } = await params;
  const deleted = await deleteChannelConnection(adminDb, auth.user.uid, id);
  if (!deleted) {
    return NextResponse.json({ error: "Channel connection not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}


/**
 * Links, or unlinks, the account you message your agent from.
 *
 * `{ action: "link" }` returns a one-time code. Send it from the account you
 * want to use, in the channel you connected, and that account (and only that
 * one) can talk to your agent there. The code is shown once and only its hash
 * is stored.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    if (body.action === "unlink") {
      await unlinkChannel(adminDb, auth.user.uid, id);
      return NextResponse.json({ ok: true });
    }
    if (body.action !== "link") {
      return NextResponse.json({ error: "Choose link or unlink." }, { status: 422 });
    }
    const connection = await getChannelConnection(adminDb, auth.user.uid, id);
    if (!connection) return NextResponse.json({ error: "Channel connection not found." }, { status: 404 });
    if (!canChatWithAgent(connection.provider)) {
      return NextResponse.json(
        { error: "You can chat with your agent from Telegram, Slack, WhatsApp and email. This channel type cannot identify who is writing yet." },
        { status: 422 }
      );
    }
    const rate = await checkChatRateLimit(`channel-link:${auth.user.uid}`);
    if (!rate.allowed) {
      return NextResponse.json({ error: "Too many attempts. Please try again shortly." }, { status: 429 });
    }
    const { code, expiresAt } = await createChannelLinkCode(adminDb, auth.user.uid, id);
    return NextResponse.json(
      {
        code,
        expiresAt,
        expiresInMinutes: Math.round(LINK_CODE_TTL_MS / 60_000),
        instruction: `Send ${code} from the account you want to use, in the channel you connected.`,
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    if (error instanceof AgentChannelLinkError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Could not update the channel link." }, { status: 400 });
  }
}
