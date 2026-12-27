import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { renameApiKey, revokeApiKey } from "@/lib/developer/api-key-store";
import { REARVY_API_KEY_IDENTITY } from "@/lib/developer/rearvy-api-key";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DeveloperKeysApi");

/**
 * Renames a key's nickname. The new label is filtered first: a nickname that
 * claims the credential belongs to another provider is refused, the canonical
 * "Rearvy API key" name is kept, and the response explains why.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ keyId: string }> }
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const { keyId } = await params;
    const body = await readJsonRecord(request);
    const result = await renameApiKey(user.uid, keyId, body.label);

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 404 });
    }

    return NextResponse.json({
      identity: REARVY_API_KEY_IDENTITY,
      api_key: result.apiKey,
      label_rejected: result.labelDecision.rejected,
      label_notice: result.labelDecision.reason,
      identity_statement: result.labelDecision.identityStatement,
    });
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }

    log.error("Failed to rename API key:", err);
    return NextResponse.json({ error: "Failed to rename API key" }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ keyId: string }> }
) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const { keyId } = await params;
    const result = await revokeApiKey(user.uid, keyId);

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 404 });
    }

    return NextResponse.json({ api_key: result.apiKey });
  } catch (err) {
    log.error("Failed to revoke API key:", err);
    return NextResponse.json({ error: "Failed to revoke API key" }, { status: 500 });
  }
}
