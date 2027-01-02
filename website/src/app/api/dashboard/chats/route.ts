import { NextRequest, NextResponse } from "next/server";
import { getUserFromRequest } from "@/lib/firebase/server";
import { dashboardHistory } from "@/lib/chat/dashboard-history";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DashboardChatsApi");

export async function GET(request: NextRequest) {
  try {
    const { data, error } = await getUserFromRequest(request);
    if (error || !data.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = data.user.id;

    try {
      const chats = await dashboardHistory(
        userId,
        request.nextUrl.searchParams.get("refresh") === "1",
      );
      return NextResponse.json({ chats });
    } catch (dbError) {
      log.error("Error fetching chats from Firestore:", dbError);
      return NextResponse.json(
        { error: "Chat history is temporarily unavailable" },
        { status: 503 },
      );
    }
  } catch (error) {
    log.error("Error fetching chats:", error);
    return NextResponse.json(
      { error: "Failed to fetch chats" },
      { status: 500 },
    );
  }
}
