import assert from "node:assert/strict";
import test from "node:test";
import { cosineSimilarity, rankKnowledgeByKeywords } from "./retriever";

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
