import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { splitTextIntoChunks } from "./chunker";
import { embeddingModel, getEmbedding } from "./embedder";
import type { KnowledgeDocument, KnowledgeChunk } from "./types";
import { createServerLogger } from "@/lib/server-logger";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import type { TenantContext } from "@/lib/tenancy/context";
import { canWrite, normalizeVisibility, type Visibility } from "@/lib/tenancy/visibility";

const log = createServerLogger("Knowledge:IngestionPipeline");

export interface IngestDocumentOptions {
  userId: string;
  projectId?: string | null;
  title: string;
  sourceType: "file" | "url" | "text";
  sourceIdentifier: string;
  text: string;
  mimeType?: string;
  sourceUpdatedAt?: string;
  /** A business member adding company knowledge. Absent means personal knowledge, as before. */
  tenant?: TenantContext;
  /** Who in the business may read it (default staff). Ignored for personal knowledge. */
  visibility?: Visibility;
  /** Tests inject a database and an embedder. */
  db?: Firestore;
  embed?: typeof getEmbedding;
}

/** The fields that tie a document and its chunks to a business, or none for personal knowledge. */
export function tenantFieldsFor(options: Pick<IngestDocumentOptions, "tenant" | "visibility">): { tenantId?: string; visibility?: Visibility } {
  const { tenant } = options;
  if (!tenant || tenant.kind !== "business") return {};
  const visibility = normalizeVisibility(options.visibility ?? "staff");
  if (!canWrite(tenant.role, visibility)) throw new Error("You can not add knowledge at that visibility. Ask the business owner.");
  return { tenantId: tenant.tenantId, visibility };
}

/**
 * Ingests a new document into the RAG vector store.
 * Splits text into chunks, generates vector embeddings, and stores in Firestore.
 */
export async function ingestDocument(options: IngestDocumentOptions): Promise<string> {
  const {
    userId,
    projectId = null,
    title,
    sourceType,
    sourceIdentifier,
    text,
    mimeType = "text/plain",
    sourceUpdatedAt,
  } = options;

  log.info(`Starting ingestion for document "${title}" (${text.length} chars)`);
  const scope = tenantFieldsFor(options);

  const db = options.db ?? adminDb;
  const embed = options.embed ?? getEmbedding;
  const now = new Date().toISOString();

  // 1. Create Document record
  const docRef = db.collection(COLLECTIONS.KNOWLEDGE_DOCUMENTS || "knowledge_documents").doc();
  const knowledgeDoc: KnowledgeDocument = {
    id: docRef.id,
    userId,
    ...scope,
    projectId,
    title,
    sourceType,
    sourceIdentifier,
    mimeType,
    createdAt: now,
    updatedAt: now,
    sourceUpdatedAt: sourceUpdatedAt ?? now,
  };


  // 2. Chunk text
  const textChunks = splitTextIntoChunks(text);
  log.info(`Document split into ${textChunks.length} chunks.`);

  // 3. Embed every chunk first, so a failure writes nothing.
  const prepared: Array<{ ref: DocumentReference; chunk: KnowledgeChunk }> = [];
  for (let i = 0; i < textChunks.length; i++) {
    const chunkText = textChunks[i];
    const embedding = await embed(chunkText, "passage");
    if (!embedding) {
      throw new Error(
        "Knowledge ingestion stopped because a valid embedding could not be generated. Check NVIDIA embedding configuration."
      );
    }

    const chunkRef = db.collection(COLLECTIONS.KNOWLEDGE_CHUNKS || "knowledge_chunks").doc();
    const knowledgeChunk: KnowledgeChunk = {
      id: chunkRef.id,
      documentId: docRef.id,
      userId,
      ...scope,
      projectId,
      text: chunkText,
      embeddingModel: embeddingModel(),
      embedding,
      chunkIndex: i,
    };

    prepared.push({ ref: chunkRef, chunk: knowledgeChunk });
  }

  // 4. Write the record, then the chunks in batches (one Firestore batch holds at most 500 writes, so a long
  // document used to fail outright). If a batch fails, what was written is removed again.
  await docRef.set(knowledgeDoc);
  try {
    for (let offset = 0; offset < prepared.length; offset += 400) {
      const batch = db.batch();
      prepared.slice(offset, offset + 400).forEach(({ ref, chunk }) => batch.set(ref, chunk));
      await batch.commit();
    }
  } catch (error) {
    await Promise.all(prepared.map(({ ref }) => ref.delete().catch(() => undefined)));
    await docRef.delete().catch(() => undefined);
    throw error;
  }
  log.info(`Ingestion complete for document ${docRef.id}. Total chunks stored: ${textChunks.length}`);
  return docRef.id;
}
