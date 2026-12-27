import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { KnowledgeLifecycleError, deleteKnowledgeDocument, replaceKnowledgeDocument, setKnowledgeDocumentVisibility } from "@/lib/knowledge/lifecycle";
import { createServerLogger } from "@/lib/server-logger";
import { resolveRequestTenant } from "@/lib/tenancy/context";
import type { Visibility } from "@/lib/tenancy/visibility";

export const runtime = "nodejs";
// Re-indexing a long document embeds every chunk.
export const maxDuration = 120;

const log = createServerLogger("Api:KnowledgeDocument");
const PRIVATE = { "Cache-Control": "private, no-store" };
type Context = { params: Promise<{ id: string }> };

function failure(error: unknown, fallback: string) {
  if (error instanceof KnowledgeLifecycleError) return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
  if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
  log.error(fallback, error);
  return NextResponse.json({ error: fallback }, { status: 500, headers: PRIVATE });
}

/** DELETE /api/knowledge/:id - Delete a document and everything made from it. Returns a receipt. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const tenant = await resolveRequestTenant(auth.user!);
    const { receipt, chunksDeleted } = await deleteKnowledgeDocument(adminDb, tenant, id);
    return NextResponse.json({ ok: true, deleted: true, chunksDeleted, receipt: { code: receipt.code, at: receipt.at } }, { headers: PRIVATE });
  } catch (error) {
    return failure(error, "Could not delete the document.");
  }
}

/** PUT /api/knowledge/:id - Replace a document's text. The old text stops being searchable as the new text starts. */
export async function PUT(request: NextRequest, { params }: Context) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const { id } = await params;
    const body = await readJsonRecord(request);
    const tenant = await resolveRequestTenant(auth.user!);
    // Sharing only: no new text, just who the document is shared with.
    if (typeof body.visibility === "string" && typeof body.text !== "string") {
      const changed = await setKnowledgeDocumentVisibility(adminDb, tenant, id, body.visibility as Visibility);
      return NextResponse.json({ ok: true, ...changed }, { headers: PRIVATE });
    }
    const result = await replaceKnowledgeDocument(adminDb, tenant, id, {
      text: typeof body.text === "string" ? body.text : "",
      title: typeof body.title === "string" ? body.title : undefined,
    });
    return NextResponse.json(
      { ok: true, chunksWritten: result.chunksWritten, chunksRemoved: result.chunksRemoved, receipt: { code: result.receipt.code, at: result.receipt.at } },
      { headers: PRIVATE }
    );
  } catch (error) {
    return failure(error, "Could not update the document.");
  }
}
