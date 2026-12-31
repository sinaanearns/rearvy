/**
 * Types for Knowledge Base / RAG Pipeline
 */

export interface KnowledgeDocument {
  id: string;
  userId: string;
  /** Set when the document belongs to a business: the company id. Absent means personal to userId. */
  tenantId?: string;
  /** Who in the business may read it. Only set together with tenantId. */
  visibility?: "owner" | "staff" | "public";
  projectId: string | null;
  title: string;
  sourceType: "file" | "url" | "text";
  sourceIdentifier: string; // File name or URL
  mimeType?: string;
  createdAt: string;
  updatedAt: string;
  sourceUpdatedAt?: string;
}

export interface KnowledgeChunk {
  id: string;
  documentId: string;
  userId: string;
  tenantId?: string;
  visibility?: "owner" | "staff" | "public";
  projectId: string | null;
  text: string;
  embeddingModel?: string;
  embedding: number[]; // Vector representation
  chunkIndex: number;
}
