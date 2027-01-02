/** Exact cosine search on private per-account vectors. No external vector database. */
export const embeddingModel = "@cf/baai/bge-base-en-v1.5";
export const dimensions = 768;
export interface Encoder {
  run(model: string, input: { text: string[] }): Promise<{ data?: number[][] }>;
}

export function passages(text: string) {
  const result: { text: string; offset: number }[] = [];
  for (let start = 0; start < text.length; ) {
    let end = Math.min(text.length, start + 800);
    if (end < text.length) {
      const boundary = text.lastIndexOf(" ", end);
      if (boundary > start + 500) end = boundary;
    }
    result.push({ text: text.slice(start, end), offset: start });
    if (end === text.length) break;
    start = end - 100;
  }
  return result;
}
export async function encode(ai: Encoder, text: string[]) {
  const response = await ai.run(embeddingModel, { text });
  if (!Array.isArray(response.data) || response.data.length !== text.length)
    throw new Error("Missing embeddings");
  return response.data.map((values) => {
    if (
      !Array.isArray(values) ||
      values.length !== dimensions ||
      !values.every(Number.isFinite)
    )
      throw new Error("Invalid embedding");
    const norm = Math.hypot(...values);
    if (!norm || !Number.isFinite(norm)) throw new Error("Invalid norm");
    return Float32Array.from(values, (x) => x / norm);
  });
}
export function pack(vector: Float32Array) {
  return btoa(
    String.fromCharCode(
      ...new Uint8Array(vector.buffer, vector.byteOffset, vector.byteLength),
    ),
  );
}
export function similarity(query: Float32Array, packed: string) {
  const values = new Float32Array(
    Uint8Array.from(atob(packed), (c) => c.charCodeAt(0)).buffer,
  );
  if (values.length !== dimensions || query.length !== dimensions)
    throw new Error("Mismatched vector dimensions");
  let score = 0;
  for (let i = 0; i < values.length; i++) score += values[i] * query[i];
  return score;
}
export type StoredRow = {
  id: string;
  sourceVersion?: string;
  role: "user" | "assistant";
  paired?: boolean;
  time: number;
  slot?: string;
  words: string[];
  chunks?: { offset: number; vector: string }[];
};
type Chunk = { row: StoredRow; text: string; offset: number };
export async function embedRows(ai: Encoder, queue: Chunk[]) {
  for (let i = 0; i < queue.length; i += 16) {
    const part = queue.slice(i, i + 16);
    const vectors = await encode(
      ai,
      part.map((c) => c.text),
    );
    for (const [j, { row, offset }] of part.entries()) {
      (row.chunks ??= []).push({ offset, vector: pack(vectors[j]) });
    }
  }
}
export function scoreRow(
  row: StoredRow,
  vector: Float32Array | undefined,
  keys: string[],
) {
  const { chunks, words, ...rest } = row;
  let best = 0,
    offset = 0;
  if (vector)
    for (const chunk of chunks ?? []) {
      const score = similarity(vector, chunk.vector);
      if (score > best) {
        best = score;
        offset = chunk.offset;
      }
    }
  const matched = keys.filter((k) => words.includes(k));
  return {
    ...rest,
    words: matched.length ? matched : words.length ? [""] : [],
    similarity: best,
    offset,
  };
}
