/**
 * Helper to split long text into smaller segments with configured overlap.
 * Uses character-based splitting as a fast and reliable proxy for token counts.
 */
export function splitTextIntoChunks(
  text: string,
  chunkSize = 1000,
  overlap = 200
): string[] {
  if (text.length <= chunkSize) {
    return [text];
  }

  const chunks: string[] = [];
  // A word boundary is only used when it keeps the chunk at least this long.
  // Snapping to a space near the start used to move the next start backwards
  // (endIndex - overlap < startIndex) and loop forever on text such as
  // "a " followed by a long unbroken run. With this floor every chunk advances
  // by at least minimumLength - overlap characters.
  const minimumLength = Math.min(chunkSize, Math.max(overlap + 1, Math.floor(chunkSize * 0.8)));
  let startIndex = 0;

  while (startIndex < text.length) {
    let endIndex = Math.min(startIndex + chunkSize, text.length);

    if (endIndex < text.length) {
      // Find the nearest word boundary so we do not chop words in half
      const boundaryIndex = text.lastIndexOf(" ", endIndex);
      if (boundaryIndex >= startIndex + minimumLength) {
        endIndex = boundaryIndex;
      }
    }

    const chunk = text.slice(startIndex, endIndex).trim();
    if (chunk.length > 0) {
      chunks.push(chunk);
    }

    if (endIndex >= text.length) break;
    startIndex = endIndex - overlap;
  }

  return chunks;
}
