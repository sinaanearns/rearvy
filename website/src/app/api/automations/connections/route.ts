import { NextRequest, NextResponse } from "next/server";

import { isComposioConfigured } from "@/lib/ai/composio";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { connect, disconnect, listConnections } from "@/lib/flows/connections";
import { automationErrorResponse } from "../respond";

export const runtime = "nodejs";

/** The owner's automation connections, plus whether Rearvy's own Composio is available. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    return NextResponse.json({
      connections: await listConnections(adminDb, auth.user.uid),
      builtInComposio: isComposioConfigured(),
    });
  } catch (error) {
    return automationErrorResponse(error, "Failed to load your connections.");
  }
}

/** `{ provider, url, apiKey? }`: tests and saves the endpoint encrypted, or returns `signInUrl` when the server wants an OAuth sign-in. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const body = (await readJsonRecord(request)) ?? {};
    const redirectUrl = `${request.nextUrl.origin}/api/automations/connections/oauth/callback`;
    const result = await connect(adminDb, auth.user.uid, body, redirectUrl);
    return NextResponse.json(result, { status: "connection" in result ? 201 : 200 });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid request body." }, { status: 400 });
    }
    return automationErrorResponse(error, "Failed to connect.");
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const id = request.nextUrl.searchParams.get("id") ?? "";
  try {
    await disconnect(adminDb, auth.user.uid, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return automationErrorResponse(error, "Failed to disconnect.");
  }
}
