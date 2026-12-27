import { requireAuth } from "@/lib/firebase/middleware";
import { resolveRequestTenant } from "@/lib/tenancy/context";
import { VISIBILITIES, type Visibility } from "@/lib/tenancy/visibility";
import { ingestDocument } from "@/lib/knowledge/ingestion-pipeline";
import { listVisibleDocuments } from "@/lib/knowledge/lifecycle";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const log = createServerLogger("Api:Knowledge");

/** POST /api/knowledge - Ingest document */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth.error) {
    return auth.error;
  }
  const userId = auth.user!.uid;

  try {
    const body = await req.json();
    const { title, sourceType = "text", sourceIdentifier = "manual", text, projectId = null, shared = false } = body;
    // Business members add company knowledge only when they say so (shared: true); otherwise it stays personal.
    const visibility: Visibility | undefined = VISIBILITIES.includes(body.visibility) ? body.visibility : undefined;
    const tenant = shared === true ? await resolveRequestTenant(auth.user!) : undefined;

    if (!title || !text) {
      return NextResponse.json({ error: "Missing title or text" }, { status: 400 });
    }

    const docId = await ingestDocument({
      userId,
      projectId,
      title,
      sourceType,
      sourceIdentifier,
      text,
      tenant,
      visibility,
    });

    return NextResponse.json({ ok: true, id: docId });
  } catch (error) {
    log.error("Failed to ingest document", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Ingestion failed" },
      { status: 500 }
    );
  }
}

/** GET /api/knowledge - List user documents */
export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth.error) {
    return auth.error;
  }
  const userId = auth.user!.uid;

  try {
    const docs = await listVisibleDocuments(adminDb, await resolveRequestTenant(auth.user!));
    return NextResponse.json(docs);
  } catch (error) {
    log.error("Failed to list documents", error);
    return NextResponse.json({ error: "Listing failed" }, { status: 500 });
  }
}
