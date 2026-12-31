import assert from "node:assert/strict";
import test from "node:test";
import { embeddingModel } from "./embedder";
import { cosineSimilarity, rankKnowledgeByKeywords, retrieveKnowledge } from "./retriever";

test("keyword retrieval ranks relevant documents and keeps the top-five bound", () => {
  const chunks = ["unrelated holiday", "revenue", "revenue profit margin", ...Array(8).fill("profit")].map((text, index) => ({
    id: String(index), documentId: `doc-${index}`, userId: "tenant", projectId: null, chunkIndex: index, embedding: [], text,
  }));
  const results = rankKnowledgeByKeywords(chunks, "revenue profit margin", 100);
  assert.equal(results.length, 5);
  assert.equal(results[0].chunk.documentId, "doc-2");
  assert.equal(results.some(result => result.chunk.id === "0"), false);
  assert.deepEqual(rankKnowledgeByKeywords(chunks, ""), []);
});

test("cosineSimilarity computes correct vector alignment", () => {
  const v1 = [1, 0, 0];
  const v2 = [1, 0, 0];
  const v3 = [0, 1, 0];

  assert.equal(cosineSimilarity(v1, v2), 1);
  assert.equal(cosineSimilarity(v1, v3), 0);
});

test("cosineSimilarity returns 0 for different dimensions", () => {
  assert.equal(cosineSimilarity([1, 2], [1, 2, 3]), 0);
});

test("legacy vectors use keywords even when their dimensions match the current model", async () => {
  const docs = [
    { id: "legacy", text: "unrelated", embedding: [1, 0] },
    { id: "keyword", text: "invoice", embedding: [0, 1] },
    { id: "current", text: "billing", embedding: [1, 0], embeddingModel: embeddingModel() },
  ].map(chunk => ({ data: () => ({ ...chunk, userId: "alice" }) }));
  const db = {
    collection: () => ({ where: () => ({ limit: () => ({ get: async () => ({ docs }) }) }) }),
  } as unknown as NonNullable<Parameters<typeof retrieveKnowledge>[0]["db"]>;
  const results = await retrieveKnowledge({ userId: "alice", query: "invoice", db, embed: async () => [1, 0] });
  assert.deepEqual(results.map(result => result.chunk.id).sort(), ["current", "keyword"]);
});
