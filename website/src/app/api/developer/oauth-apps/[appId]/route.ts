import { NextResponse, type NextRequest } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  deleteDeveloperOAuthClient,
  updateDeveloperOAuthClient,
} from "@/lib/developer/oauth-client-store";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DeveloperOAuthAppByIdApi");

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ appId: string }> }
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const { appId } = await params;
    const body = await readJsonRecord(request);
    const result = await updateDeveloperOAuthClient(user.uid, appId, {
      name: body.name,
      redirectUris: body.redirect_uris ?? body.redirectUris,
      allowedOrigins: body.allowed_origins ?? body.allowedOrigins,
      enabled: body.enabled,
      rotateSecret: body.rotate_secret ?? body.rotateSecret,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      app: result.app,
      ...(result.clientSecret ? { client_secret: result.clientSecret } : {}),
    });
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    log.error("Failed to update developer OAuth app:", err);
    return NextResponse.json({ error: "Failed to update Rearvy Authentication app" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ appId: string }> }
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const { appId } = await params;
    const result = await deleteDeveloperOAuthClient(user.uid, appId);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 404 });
    }
    return NextResponse.json({ deleted: true });
  } catch (err) {
    log.error("Failed to delete developer OAuth app:", err);
    return NextResponse.json({ error: "Failed to delete Rearvy Authentication app" }, { status: 500 });
  }
}

