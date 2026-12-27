import type { NextRequest } from "next/server";

import { requireRearvyApiKey } from "@/lib/developer/api-auth";
import {
  deleteOwnedKnowledgeDocument,
  getOwnedKnowledgeDocument,
} from "@/lib/developer/public-api-knowledge";
import { publicApiErrorResponse, publicApiJson } from "@/lib/developer/public-api-response";
import { adminDb } from "@/lib/firebase/admin";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("RearvyApiKnowledgeDocument");
type RouteContext = { params: Promise<{ documentId: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "knowledge",
    rateLimitBucket: "read",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const { documentId } = await context.params;
    const owned = await getOwnedKnowledgeDocument(adminDb, apiKey.userId, documentId);
    if (!owned) {
      return publicApiJson(
        { error: { type: "not_found", message: "Knowledge document not found." } },
        { status: 404, rateLimit, requestId }
      );
    }
    return publicApiJson(
      { object: "knowledge.document", ...owned.serialized },
      { rateLimit, requestId }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to read the knowledge document.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Knowledge document read failed (${requestId}):`, cause),
    });
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await requireRearvyApiKey(request, {
    requiredScope: "knowledge",
    rateLimitBucket: "write",
  });
  if (auth.error) return auth.error;
  const { apiKey, rateLimit, requestId } = auth;

  try {
    const { documentId } = await context.params;
    const deleted = await deleteOwnedKnowledgeDocument(adminDb, apiKey.userId, documentId);
    if (!deleted) {
      return publicApiJson(
        { error: { type: "not_found", message: "Knowledge document not found." } },
        { status: 404, rateLimit, requestId }
      );
    }
    return publicApiJson(
      { object: "knowledge.document.deleted", id: documentId, deleted: true },
      { rateLimit, requestId }
    );
  } catch (error) {
    return publicApiErrorResponse(error, "Failed to delete the knowledge document.", {
      rateLimit,
      requestId,
      log: (cause) => log.error(`Knowledge document deletion failed (${requestId}):`, cause),
    });
  }
}
