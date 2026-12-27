import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { createApiKey, listApiKeys } from "@/lib/developer/api-key-store";
import { REARVY_API_KEY_IDENTITY } from "@/lib/developer/rearvy-api-key";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DeveloperKeysApi");

export async function GET(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    return NextResponse.json({
      identity: REARVY_API_KEY_IDENTITY,
      keys: await listApiKeys(user.uid),
    });
  } catch (err) {
    log.error("Failed to list API keys:", err);
    return NextResponse.json({ error: "Failed to list API keys" }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const { user, error } = await requireAuth(request);
  if (error) return error;

  try {
    const body = await readJsonRecord(request).catch(() => ({}) as Record<string, unknown>);
    const result = await createApiKey(user.uid, body.label);

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json(
      {
        identity: REARVY_API_KEY_IDENTITY,
        // Shown once. We only ever store its hash.
        key: result.key,
        api_key: result.apiKey,
        label_rejected: result.labelDecision.rejected,
        label_notice: result.labelDecision.reason,
        identity_statement: result.labelDecision.identityStatement,
      },
      { status: 201 }
    );
  } catch (err) {
    if (isRequestBodyError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }

    log.error("Failed to create API key:", err);
    return NextResponse.json({ error: "Failed to create API key" }, { status: 500 });
  }
}
