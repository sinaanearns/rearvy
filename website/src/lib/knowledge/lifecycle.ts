import type { DocumentReference, Firestore } from "firebase-admin/firestore";

import { writeReceipt, type DataReceipt } from "@/lib/data-lifecycle/receipts";
import { taintExamplesFrom } from "@/lib/learning/examples";
import { COLLECTIONS } from "@/lib/firebase/schema";
import type { TenantContext } from "@/lib/tenancy/context";
import { VISIBILITIES, canSee, normalizeVisibility, type Visibility } from "@/lib/tenancy/visibility";
import { splitTextIntoChunks } from "./chunker";
import { embeddingModel, getEmbedding } from "./embedder";
import type { KnowledgeChunk, KnowledgeDocument } from "./types";

/**
 * Deleting and editing knowledge documents. A document is its record plus every chunk made from it; both go
 * together, nothing is left searchable, and a receipt (hashes and counts, never content) comes back.
 */

const DOCUMENTS = () => COLLECTIONS.KNOWLEDGE_DOCUMENTS || "knowledge_documents";
const CHUNKS = () => COLLECTIONS.KNOWLEDGE_CHUNKS || "knowledge_chunks";
const BATCH = 400;
const MAX_CHUNKS_PER_DOCUMENT = 2_000;

export class KnowledgeLifecycleError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 422 | 502 = 400
  ) {
    super(message);
    this.name = "KnowledgeLifecycleError";
  }
}

/**
 * Who may delete or edit a document. Personal documents: only the person who added them. Company documents:
 * only inside that company, only if the caller may see them, and only the owner or the person who added them.
 */
export function canManageDocument(document: Pick<KnowledgeDocument, "userId" | "tenantId" | "visibility">, tenant: TenantContext): boolean {
  if (tenant.role === "public") return false;
  if (document.tenantId) {
    if (document.tenantId !== tenant.tenantId || !canSee(tenant.role, document.visibility)) return false;
    return tenant.role === "owner" || document.userId === tenant.userId;
  }
  return document.userId === tenant.userId;
}

async function loadManageable(db: Firestore, tenant: TenantContext, documentId: string) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/.test(documentId)) throw new KnowledgeLifecycleError("That document id is not valid.", 400);
  const snapshot = await db.collection(DOCUMENTS()).doc(documentId).get();
  const data = snapshot.data() as KnowledgeDocument | undefined;
  // A document you may not manage looks exactly like one that does not exist.
  if (!snapshot.exists || !data || !canManageDocument(data, tenant)) throw new KnowledgeLifecycleError("Document not found.", 404);
  return { ref: snapshot.ref as DocumentReference, data };
}

async function chunkRefsOf(db: Firestore, document: KnowledgeDocument, documentId: string): Promise<DocumentReference[]> {
  const snapshot = await db.collection(CHUNKS()).where("documentId", "==", documentId).get();
  // Defence in depth: only chunks that belong to this document's owner and company.
  return snapshot.docs
    .filter((doc) => {
      const chunk = doc.data() as KnowledgeChunk;
      return chunk.userId === document.userId && (chunk.tenantId ?? null) === (document.tenantId ?? null);
    })
    .map((doc) => doc.ref as DocumentReference);
}

async function deleteAll(db: Firestore, refs: DocumentReference[]) {
  for (let offset = 0; offset < refs.length; offset += BATCH) {
    const batch = db.batch();
    refs.slice(offset, offset + BATCH).forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

export async function deleteKnowledgeDocument(
  db: Firestore,
  tenant: TenantContext,
  documentId: string
): Promise<{ receipt: DataReceipt; chunksDeleted: number }> {
  const { ref, data } = await loadManageable(db, tenant, documentId);
  const chunkRefs = await chunkRefsOf(db, data, documentId);
  // Chunks first: if the process stops half way, the document record remains and the delete can simply be repeated.
  await deleteAll(db, chunkRefs);
  await ref.delete();
  // Anything learned from this document can no longer be used.
  const examplesTainted = await taintExamplesFrom(db, data.tenantId ?? tenant.tenantId, [`doc:${documentId}`], "source_deleted");
  const receipt = await writeReceipt(db, {
    tenantId: data.tenantId ?? tenant.tenantId,
    userId: tenant.userId,
    kind: "knowledge_document",
    action: "deleted",
    subject: documentId,
    counts: { chunks: chunkRefs.length, examples_tainted: examplesTainted },
  });
  return { receipt, chunksDeleted: chunkRefs.length };
}

export type EmbedFn = typeof getEmbedding;

/**
 * Replaces a document's text. The new chunks are embedded first (so a failure changes nothing), written, and
 * only then are the old chunks removed, so the old text stops being searchable as soon as the new text is.
 */
export async function replaceKnowledgeDocument(
  db: Firestore,
  tenant: TenantContext,
  documentId: string,
  input: { text: string; title?: string },
  embed: EmbedFn = getEmbedding
): Promise<{ receipt: DataReceipt; chunksWritten: number; chunksRemoved: number }> {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) throw new KnowledgeLifecycleError("Send the new text of the document.", 400);
  const { ref, data } = await loadManageable(db, tenant, documentId);
  const pieces = splitTextIntoChunks(text);
  if (pieces.length > MAX_CHUNKS_PER_DOCUMENT) throw new KnowledgeLifecycleError("That document is too long. Split it into parts.", 422);

  const embedded: Array<{ text: string; embedding: number[] }> = [];
  for (const piece of pieces) {
    const embedding = await embed(piece, "passage");
    if (!embedding) throw new KnowledgeLifecycleError("Could not index the new text, so nothing was changed. Try again.", 502);
    embedded.push({ text: piece, embedding });
  }

  const oldRefs = await chunkRefsOf(db, data, documentId);
  const now = new Date().toISOString();
  const fresh = embedded.map((item, index) => {
    const chunkRef = db.collection(CHUNKS()).doc();
    const chunk: KnowledgeChunk = {
      id: chunkRef.id,
      documentId,
      userId: data.userId,
      ...(data.tenantId ? { tenantId: data.tenantId, visibility: data.visibility } : {}),
      projectId: data.projectId,
      text: item.text,
      embeddingModel: embeddingModel(),
      embedding: item.embedding,
      chunkIndex: index,
    };
    return { ref: chunkRef, chunk };
  });
  for (let offset = 0; offset < fresh.length; offset += BATCH) {
    const batch = db.batch();
    fresh.slice(offset, offset + BATCH).forEach(({ ref: chunkRef, chunk }) => batch.set(chunkRef, chunk));
    await batch.commit();
  }
  await deleteAll(db, oldRefs);
  await ref.set({ updatedAt: now, ...(input.title?.trim() ? { title: input.title.trim().slice(0, 300) } : {}) }, { merge: true });
  // Examples written from the old text may repeat what was just replaced.
  const examplesTainted = await taintExamplesFrom(db, data.tenantId ?? tenant.tenantId, [`doc:${documentId}`], "source_changed");
  const receipt = await writeReceipt(db, {
    tenantId: data.tenantId ?? tenant.tenantId,
    userId: tenant.userId,
    kind: "knowledge_document",
    action: "replaced",
    subject: documentId,
    counts: { chunks_removed: oldRefs.length, chunks_written: fresh.length, examples_tainted: examplesTainted },
  });
  return { receipt, chunksWritten: fresh.length, chunksRemoved: oldRefs.length };
}

const ORDER: Record<Visibility, number> = { owner: 0, staff: 1, public: 2 };

/**
 * Changes who a company document is shared with. Only the owner may, and only for company documents (personal
 * ones are never shared). The chunks move first, so narrowing stops showing the text at once; examples the
 * assistant learned from a document that just became less visible are switched off, because they were written
 * for a wider audience.
 */
export async function setKnowledgeDocumentVisibility(
  db: Firestore,
  tenant: TenantContext,
  documentId: string,
  visibility: Visibility
): Promise<{ changed: boolean; chunksUpdated: number; examplesTainted: number }> {
  if (!VISIBILITIES.includes(visibility)) throw new KnowledgeLifecycleError("Choose owner, staff or public.", 400);
  if (tenant.role !== "owner") throw new KnowledgeLifecycleError("Only the owner can change who a document is shared with.", 403);
  const { ref, data } = await loadManageable(db, tenant, documentId);
  if (!data.tenantId) throw new KnowledgeLifecycleError("Personal documents are never shared, so there is nothing to change.", 422);
  const before = normalizeVisibility(data.visibility);
  if (before === visibility) return { changed: false, chunksUpdated: 0, examplesTainted: 0 };

  const chunkRefs = await chunkRefsOf(db, data, documentId);
  for (let offset = 0; offset < chunkRefs.length; offset += BATCH) {
    const batch = db.batch();
    chunkRefs.slice(offset, offset + BATCH).forEach((chunkRef) => batch.set(chunkRef, { visibility }, { merge: true }));
    await batch.commit();
  }
  await ref.set({ visibility, updatedAt: new Date().toISOString() }, { merge: true });
  const examplesTainted =
    ORDER[visibility] < ORDER[before] ? await taintExamplesFrom(db, data.tenantId, [`doc:${documentId}`], "visibility_narrowed") : 0;
  return { changed: true, chunksUpdated: chunkRefs.length, examplesTainted };
}

/** The documents a caller may see: their own personal ones, and the company's at their role. */
export async function listVisibleDocuments(db: Firestore, tenant: TenantContext): Promise<KnowledgeDocument[]> {
  const collection = db.collection(DOCUMENTS());
  const queries = [] as Array<Promise<{ docs: Array<{ data(): unknown }> }>>;
  if (tenant.role !== "public" && tenant.userId) queries.push(collection.where("userId", "==", tenant.userId).limit(500).get());
  if (tenant.kind === "business") queries.push(collection.where("tenantId", "==", tenant.tenantId).limit(500).get());
  const seen = new Set<string>();
  const documents: KnowledgeDocument[] = [];
  for (const snapshot of await Promise.all(queries)) {
    for (const doc of snapshot.docs) {
      const data = doc.data() as KnowledgeDocument;
      if (seen.has(data.id)) continue;
      const visible = data.tenantId ? data.tenantId === tenant.tenantId && canSee(tenant.role, data.visibility) : data.userId === tenant.userId && tenant.role !== "public";
      if (!visible) continue;
      seen.add(data.id);
      documents.push(data);
    }
  }
  return documents.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
