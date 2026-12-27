import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import {
  listPushTokens,
  registerPushToken,
  removePushToken,
} from "@/lib/notifications/push-store";

export const runtime = "nodejs";

const log = createServerLogger("NotificationTokensApi");

const registerSchema = z
  .object({
    token: z.string().min(32).max(4096),
    platform: z.enum(["web", "android", "ios", "desktop"]).optional(),
    label: z.string().max(120).optional(),
  })
  .strict();

const removeSchema = z.object({ token: z.string().min(32).max(4096) }).strict();

/** Registers this device to receive push notifications. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const parsed = registerSchema.safeParse(await readJsonRecord(request));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid token registration." },
        { status: 422 }
      );
    }
    const token = await registerPushToken(auth.user.uid, parsed.data);
    if (!token) {
      return NextResponse.json(
        { error: "That value is not a usable push registration token." },
        { status: 422 }
      );
    }
    return NextResponse.json(
      { token: { platform: token.platform, label: token.label } },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to register a push token:", error);
    return NextResponse.json(
      { error: "The device could not be registered for notifications." },
      { status: 500 }
    );
  }
}

/** Lists the caller's registered devices, without exposing raw tokens. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const tokens = await listPushTokens(auth.user.uid);
    return NextResponse.json(
      {
        devices: tokens.map((token) => ({
          platform: token.platform,
          label: token.label,
          lastSeenAt: token.last_seen_at,
          // Only a short suffix, so a device is identifiable without the token
          // itself ever leaving the server.
          tokenSuffix: token.token.slice(-6),
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    log.error("Failed to list push tokens:", error);
    return NextResponse.json(
      { error: "Registered devices are unavailable." },
      { status: 500 }
    );
  }
}

/** Unregisters a device, e.g. on sign-out or when the user revokes permission. */
export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    // Accept the older query form for compatibility; new clients keep tokens
    // out of URLs and access logs by sending a JSON body.
    const body = request.headers.get("content-type")?.includes("application/json")
      ? await readJsonRecord(request)
      : { token: new URL(request.url).searchParams.get("token") };
    const parsed = removeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "A valid token is required." }, { status: 422 });
    }
    const removed = await removePushToken(auth.user.uid, parsed.data.token);
    return NextResponse.json(
      { removed },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    log.error("Failed to remove a push token:", error);
    return NextResponse.json(
      { error: "The device could not be unregistered." },
      { status: 500 }
    );
  }
}
