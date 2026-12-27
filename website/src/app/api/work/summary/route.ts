import { NextRequest, NextResponse } from "next/server";
import { isManagedWebRuntime } from "@/lib/utils/server-runtime";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("WorkSummaryApi");

async function countUserDocs(collection: string, userId: string) {
  const snapshot = await adminDb.collection(collection).where("user_id", "==", userId).count().get();
  return snapshot.data().count;
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const isDesktop =
      request.headers.get("x-rearvy-desktop") === "1" ||
      (request.headers.get("user-agent") || "").toLowerCase().includes("electron");
    const [
      integrations,
      mcpServers,
      automations,
      runs,
      channelConnections,
      sourceTasks,
      pairedDevices,
      tasks,
      listeners,
      processes,
      diaryEntries,
    ] = await Promise.all([
      countUserDocs(COLLECTIONS.INTEGRATIONS, auth.user.uid),
      countUserDocs(COLLECTIONS.MCP_SERVERS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_SCHEDULED_AUTOMATIONS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_AUTOMATION_RUNS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_CHANNEL_CONNECTIONS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_SOURCE_TASKS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_PAIRED_DEVICES, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_TASKS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_LISTENERS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_PROCESS_SESSIONS, auth.user.uid),
      countUserDocs(COLLECTIONS.WORK_DIARY_ENTRIES, auth.user.uid),
    ]);

    return NextResponse.json({
      counts: {
        integrations,
        mcpServers,
        automations,
        runs,
        channelConnections,
        sourceTasks,
        pairedDevices,
        tasks,
        listeners,
        processes,
        diaryEntries,
      },
      readiness: {
        desktopRuntime: isDesktop,
        browserAutomation: !isManagedWebRuntime(),
        connectors: integrations > 0,
        abilities: true,
        channels: channelConnections > 0 ? "active" : "live shells",
        sources: sourceTasks > 0 ? "active" : "ready",
        listeners: listeners > 0 ? "active" : "ready",
        processes: processes > 0 ? "active" : "ready",
        pairing: isDesktop ? "local" : "web",
        pairedDevices,
      },
    });
  } catch (error) {
    log.error("Failed to build work summary:", error);
    return NextResponse.json(
      { error: "Failed to build work summary." },
      { status: 500 }
    );
  }
}
