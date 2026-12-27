import { NextResponse, type NextRequest } from "next/server";

import { selectMariaHistory, type MariaStoredMessage } from "@/lib/activity/maria-history";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { SYSTEM_CHAT_TYPE_MARIA } from "@/lib/chat/system-chats";
import { queryWithIndexFallback } from "@/lib/rearvy-connectors/data-source-memory";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("MariaHistoryApi");
const NO_STORE = { "Cache-Control": "no-store" };
/** Maria keeps a few conversations; only the most recent are read, so one request stays small. */
const MAX_CHATS = 8;
const PER_CHAT = 60;

/**
 * Maria's conversation with the signed-in person, newest first: what was said,
 * never the tool calls behind it. Optional `q` and `limit`.
 */
export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  const params = new URL(request.url).searchParams;
  const limit = Number(params.get("limit") ?? 100);
  try {
    const chats = await adminDb
      .collection(COLLECTIONS.CHATS)
      .where("user_id", "==", user.uid)
      .where("system_chat_type", "==", SYSTEM_CHAT_TYPE_MARIA)
      .limit(40)
      .get();
    const recent = chats.docs
      .map((doc) => ({ id: doc.id, updated: String(doc.data().updated_at ?? "") }))
      .sort((a, b) => b.updated.localeCompare(a.updated))
      .slice(0, MAX_CHATS);

    const messages: MariaStoredMessage[] = [];
    await Promise.all(
      recent.map(async (chat) => {
        const messageCollection = adminDb.collection(COLLECTIONS.MESSAGES);
        const docs = await queryWithIndexFallback(
          async () => (await messageCollection.where("chat_id", "==", chat.id).orderBy("created_at", "desc").limit(PER_CHAT).get()).docs,
          async () => (await messageCollection.where("chat_id", "==", chat.id).limit(PER_CHAT * 3).get()).docs
        );
        for (const doc of docs) messages.push({ id: doc.id, ...(doc.data() as Omit<MariaStoredMessage, "id">) });
      })
    );

    const history = selectMariaHistory(messages, {
      query: (params.get("q") ?? "").slice(0, 100),
      limit: Number.isFinite(limit) ? limit : 100,
    });
    return NextResponse.json({ history }, { headers: NO_STORE });
  } catch (err) {
    log.error("Could not load Maria's history", err);
    return NextResponse.json({ error: "Could not load Maria's history." }, { status: 500, headers: NO_STORE });
  }
}
