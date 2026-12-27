import { NextRequest, NextResponse } from "next/server";

import { chatRateLimitHeaders, checkChatRateLimit } from "@/lib/chat/rate-limit";
import { requireAuth } from "@/lib/firebase/middleware";
import { listCalendarEvents } from "@/lib/integrations/google-calendar/client";
import { getMeetingBotCapabilities } from "@/lib/meetings/call-presence/provider";
import { listUserCallSessions } from "@/lib/meetings/call-presence/store";
import {
  extractMeetingFromCalendarEvent,
  isCallSessionLive,
  type UpcomingMeetingItem,
} from "@/lib/meetings/call-presence/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";
export const maxDuration = 20;

const log = createServerLogger("MeetingsUpcomingApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/**
 * Returns upcoming Google Calendar meetings that include a Google Meet, Zoom,
 * or Microsoft Teams join link, merged with active/recent Maria (Rearvy) call sessions.
 */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const rate = await checkChatRateLimit(`meetings-upcoming:${auth.user.uid}`);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please try again shortly." },
      { status: 429, headers: { ...PRIVATE, ...chatRateLimitHeaders(rate) } }
    );
  }

  const capabilities = getMeetingBotCapabilities();
  const sessions = await listUserCallSessions(auth.user.uid, 20).catch((error) => {
    log.warn("Could not list call sessions:", error);
    return [];
  });
  const activeSessions = sessions.filter((s) => isCallSessionLive(s.status));
  const recentSessions = sessions.filter((s) => !isCallSessionLive(s.status)).slice(0, 10);

  let calendarConnected = false;
  let upcoming: UpcomingMeetingItem[] = [];

  try {
    const now = Date.now();
    const timeMin = new Date(now - 20 * 60 * 1000).toISOString();
    const timeMax = new Date(now + 7 * 24 * 60 * 60 * 1000).toISOString();
    const calRes = (await listCalendarEvents({
      userId: auth.user.uid,
      timeMin,
      timeMax,
      maxResults: 25,
    })) as { items?: Array<Record<string, unknown>> };

    calendarConnected = true;
    const rawItems = Array.isArray(calRes?.items) ? calRes.items : [];

    upcoming = rawItems
      .map((ev) => extractMeetingFromCalendarEvent(ev))
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .slice(0, 12)
      .map((item) => {
        const matched = activeSessions.find(
          (s) =>
            (s.calendarEventId && s.calendarEventId === item.calendarEventId) ||
            (s.meetingUrl && s.meetingUrl === item.meetingUrl)
        );
        return {
          ...item,
          activeSessionId: matched?.id ?? null,
          activePresenceMode: matched?.presenceMode ?? null,
          activeStatus: matched?.status ?? null,
        };
      });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.toLowerCase().includes("not connected")) {
      log.warn("Upcoming calendar fetch degraded:", message);
    }
    calendarConnected = false;
  }

  return NextResponse.json(
    {
      upcoming,
      activeSessions,
      recentSessions,
      capabilities,
      calendarConnected,
    },
    { headers: PRIVATE }
  );
}
