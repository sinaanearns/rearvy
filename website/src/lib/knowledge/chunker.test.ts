import assert from "node:assert/strict";
import test from "node:test";
import { splitTextIntoChunks } from "./chunker";

test("splitTextIntoChunks splits long text", () => {
  const text = "a ".repeat(1000); // 2000 characters
  const chunks = splitTextIntoChunks(text, 500, 100);
  assert.ok(chunks.length > 1);
  assert.ok(chunks[0].length <= 500);
});

test("splitTextIntoChunks returns single chunk if shorter than size", () => {
  const text = "Hello world";
  const chunks = splitTextIntoChunks(text, 100, 20);
  assert.deepEqual(chunks, ["Hello world"]);
});

test("a space right after the start no longer makes the chunker loop forever", () => {
  // Snapping to that space used to move the next start backwards, forever.
  const text = `a ${"x".repeat(5_000)}`;
  const chunks = splitTextIntoChunks(text);
  assert.ok(chunks.length > 1 && chunks.length < 20, `${chunks.length} chunks`);
  assert.ok(chunks.join("").includes("x".repeat(500)));
});

test("every chunk advances, so no character is embedded more than twice", () => {
  const words = Array.from({ length: 4_000 }, (_, index) =>
    index % 50 === 0 ? "w".repeat(400) : "word"
  ).join(" ");
  const chunks = splitTextIntoChunks(words);
  const embedded = chunks.reduce((total, chunk) => total + chunk.length, 0);
  assert.ok(embedded <= words.length * 2, `coverage ${embedded / words.length}`);
  assert.ok(chunks.every((chunk) => chunk.length <= 1_000));
});
