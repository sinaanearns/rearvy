import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { embeddingModel, getEmbedding } from "./embedder";
import type { KnowledgeChunk } from "./types";
import { createServerLogger } from "@/lib/server-logger";
import { readLocalAIConfig } from "@/lib/ai/local-ai";
import type { Firestore } from "firebase-admin/firestore";
import { soloTenant, type TenantContext } from "@/lib/tenancy/context";
import { canSee } from "@/lib/tenancy/visibility";

const log = createServerLogger("Knowledge:Retriever");
const MAX_CANDIDATE_CHUNKS = 1_000;

export interface RetrievalResult {
  chunk: KnowledgeChunk;
  similarity: number;
}

/** Bounded keyword retrieval for local chat; does not send queries to an API. */
export function rankKnowledgeByKeywords(chunks: KnowledgeChunk[], query: string, limit = 5): RetrievalResult[] {
  const words = new Set(query.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  if (!words.size) return [];
  return chunks.map(chunk => {
    const chunkWords = new Set(chunk.text.toLocaleLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
    const matches = [...words].filter(word => chunkWords.has(word)).length;
    return { chunk, similarity: matches / words.size };
  }).filter(result => result.similarity > 0)
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, Math.min(Math.max(limit, 1), 5));
}

/** Calculates cosine similarity between two numeric vectors. */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  
  let dotProduct = 0;
  let normA = 0;
  let normB = 0;
  
  for (let i = 0; i < a.length; i++) {
    dotProduct += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  
  if (normA === 0 || normB === 0) return 0;
  return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

/**
 * Searches the Knowledge Base using vector embeddings.
 * Enforces strict multi-tenant constraints (userId must match).
 */
/**
 * What a caller may read. Business knowledge (tenantId set) is readable only inside that business, at the
 * caller's role. Personal knowledge (no tenantId) belongs to the person who stored it and is never shown to
 * anyone else, not even in the same business. Outsiders (role "public") see only public business knowledge.
 */
export function chunkIsVisible(chunk: Pick<KnowledgeChunk, "userId" | "tenantId" | "visibility">, tenant: TenantContext): boolean {
  if (chunk.tenantId) return chunk.tenantId === tenant.tenantId && canSee(tenant.role, chunk.visibility);
  return tenant.role !== "public" && chunk.userId === tenant.userId;
}

async function loadCandidateChunks(db: Firestore, tenant: TenantContext, projectId: string | null): Promise<KnowledgeChunk[]> {
  const collection = db.collection(COLLECTIONS.KNOWLEDGE_CHUNKS || "knowledge_chunks");
  const queries: Array<Promise<{ docs: Array<{ data(): unknown }> }>> = [];
  const scoped = (field: string, value: string) => {
    let query = collection.where(field, "==", value);
    if (projectId) query = query.where("projectId", "==", projectId);
    return query.limit(MAX_CANDIDATE_CHUNKS).get();
  };
  // Personal knowledge is looked up by person; company knowledge by company. A caller never gets the other's.
  if (tenant.role !== "public" && tenant.userId) queries.push(scoped("userId", tenant.userId));
  if (tenant.kind === "business") queries.push(scoped("tenantId", tenant.tenantId));
  const seen = new Set<string>();
  const chunks: KnowledgeChunk[] = [];
  for (const snapshot of await Promise.all(queries)) {
    for (const doc of snapshot.docs) {
      const chunk = doc.data() as KnowledgeChunk;
      if (seen.has(chunk.id) || !chunkIsVisible(chunk, tenant)) continue;
      seen.add(chunk.id);
      chunks.push(chunk);
    }
  }
  return chunks;
}

export async function retrieveKnowledge(params: {
  userId: string;
  query: string;
  projectId?: string | null;
  limit?: number;
  /** Whose knowledge, and at what role. Absent means the person's own (solo) knowledge, as before. */
  tenant?: TenantContext;
  /** Tests inject a database and an embedder. */
  db?: Firestore;
  embed?: typeof getEmbedding;
}): Promise<RetrievalResult[]> {
  const { userId, query, projectId = null, limit = 5 } = params;
  const tenant = params.tenant ?? soloTenant(userId);

  log.info(`Retrieving ${tenant.kind} knowledge (${tenant.role}) for ${query.length} query characters.`);

  // Fetch scoped candidates first. Empty knowledge bases need no AI call.
  // Firestore does not perform the vector comparison in this implementation.
  // Bound the candidate scan so one API call cannot amplify into an unbounded read.
  const chunks = await loadCandidateChunks(params.db ?? adminDb, tenant, projectId);
  if (!chunks.length) return [];

  if (readLocalAIConfig().only) {
    return rankKnowledgeByKeywords(chunks, query, limit);
  }

  const model = embeddingModel();
  // Untagged chunks predate the 3.5 migration. Equal dimensions alone
  // do not imply that vectors occupy the same embedding space.
  const compatible: KnowledgeChunk[] = [];
  const legacy: KnowledgeChunk[] = [];
  for (const chunk of chunks) {
    const source = chunk.embeddingModel ?? "nvidia/nemotron-3-embed-1b";
    if (source === model) compatible.push(chunk);
    else legacy.push(chunk);
  }
  if (!compatible.length) return rankKnowledgeByKeywords(chunks, query, limit);

  const queryVector = await (params.embed ?? getEmbedding)(query, "query");
  if (!queryVector) {
    log.warn("Query embedding is unavailable. Using scoped keyword retrieval.");
    return rankKnowledgeByKeywords(chunks, query, limit);
  }

  const results: RetrievalResult[] = compatible
    .map((chunk) => ({ chunk, similarity: cosineSimilarity(queryVector, chunk.embedding) }))
    .concat(rankKnowledgeByKeywords(legacy, query, limit))
    .sort((a, b) => b.similarity - a.similarity);

  // Return top K matches
  const slice = results.slice(0, Math.min(Math.max(limit, 1), 5));
  log.info(`Found ${slice.length} matching knowledge chunks.`);
  return slice;
}
