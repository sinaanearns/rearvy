import "server-only";

import { FieldPath, type Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { KnowledgeLifecycleError, deleteKnowledgeDocument } from "@/lib/knowledge/lifecycle";
import type { KnowledgeDocument } from "@/lib/knowledge/types";
import { soloTenant } from "@/lib/tenancy/context";
import { PublicApiValidationError } from "./public-api-contracts";

const DOCUMENT_COLLECTION = COLLECTIONS.KNOWLEDGE_DOCUMENTS || "knowledge_documents";
const CHUNK_COLLECTION = COLLECTIONS.KNOWLEDGE_CHUNKS || "knowledge_chunks";
const MAX_LIST_LIMIT = 100;
const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/;

function validIdentifier(value: string, label: string) {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw new PublicApiValidationError("invalid_request", `${label} is invalid.`);
  }
  return value;
}

export function parseKnowledgeListQuery(url: URL) {
  const rawLimit = Number(url.searchParams.get("limit") || "20");
  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.floor(rawLimit), 1), MAX_LIST_LIMIT)
    : 20;
  const cursor = url.searchParams.get("cursor")?.trim() || null;
  const projectId = url.searchParams.get("project_id")?.trim() || null;
  if (cursor) validIdentifier(cursor, "cursor");
  if (projectId) validIdentifier(projectId, "project_id");
  return { limit, cursor, projectId };
}

function serializeDocument(id: string, value: Record<string, unknown>) {
  return {
    id,
    project_id: typeof value.projectId === "string" ? value.projectId : null,
    title: typeof value.title === "string" ? value.title : "Untitled",
    source_type: typeof value.sourceType === "string" ? value.sourceType : "text",
    source_identifier:
      typeof value.sourceIdentifier === "string" ? value.sourceIdentifier : null,
    mime_type: typeof value.mimeType === "string" ? value.mimeType : null,
    created_at: typeof value.createdAt === "string" ? value.createdAt : null,
    updated_at: typeof value.updatedAt === "string" ? value.updatedAt : null,
  };
}

export async function getOwnedKnowledgeDocument(
  db: Firestore,
  userId: string,
  documentId: string
) {
  validIdentifier(documentId, "document_id");
  const snapshot = await db.collection(DOCUMENT_COLLECTION).doc(documentId).get();
  const data = snapshot.data();
  if (!snapshot.exists || !data || data.userId !== userId) return null;
  return { ref: snapshot.ref, data, serialized: serializeDocument(snapshot.id, data) };
}

export async function listOwnedKnowledgeDocuments(
  db: Firestore,
  input: { userId: string; limit: number; cursor: string | null; projectId: string | null }
) {
  let query = db
    .collection(DOCUMENT_COLLECTION)
    .where("userId", "==", input.userId);
  if (input.projectId) query = query.where("projectId", "==", input.projectId);
  query = query.orderBy(FieldPath.documentId());
  if (input.cursor) query = query.startAfter(input.cursor);
  query = query.limit(Math.min(input.limit, MAX_LIST_LIMIT) + 1);

  const snapshot = await query.get();
  const hasMore = snapshot.docs.length > input.limit;
  const docs = snapshot.docs.slice(0, input.limit);
  return {
    data: docs.map((doc) => serializeDocument(doc.id, doc.data())),
    nextCursor: hasMore ? docs.at(-1)?.id ?? null : null,
  };
}

export async function deleteOwnedKnowledgeDocument(
  db: Firestore,
  userId: string,
  documentId: string
) {
  const owned = await getOwnedKnowledgeDocument(db, userId, documentId);
  if (!owned) return false;
  // The same cascade and receipt as the app: chunks, then the record. API keys act as the person, alone.
  try {
    await deleteKnowledgeDocument(db, soloTenant(userId), documentId);
  } catch (error) {
    // Company documents are managed from the business account, not with a personal API key.
    if (error instanceof KnowledgeLifecycleError && error.status === 404) return false;
    throw error;
  }
  return true;
}

export function serializeKnowledgeSearchResult(input: {
  chunk: {
    id: string;
    documentId: string;
    projectId: string | null;
    text: string;
    chunkIndex: number;
  };
  similarity: number;
}) {
  return {
    id: input.chunk.id,
    document_id: input.chunk.documentId,
    project_id: input.chunk.projectId,
    chunk_index: input.chunk.chunkIndex,
    text: input.chunk.text,
    similarity: input.similarity,
    citation: `knowledge://${input.chunk.documentId}#${input.chunk.id}`,
  };
}

export type SerializedKnowledgeDocument = ReturnType<typeof serializeDocument>;
export type OwnedKnowledgeDocument = KnowledgeDocument;
