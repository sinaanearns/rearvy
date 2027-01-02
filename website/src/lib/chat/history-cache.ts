import type { SearchRow } from "./history-language";
type Entry = {
  version: string;
  expires: number;
  size: number;
  rows: SearchRow[];
};
export type Index = { size: number; entries: Map<string, Entry> };

const maxUnits = 500_000;

export function remember(
  index: Index,
  key: string,
  version: string,
  rows: SearchRow[],
) {
  // Cache only identifiers and normalized terms, never a second transcript.
  // Always fetch the original messages again before including an excerpt.
  const size = 1 + rows.reduce((n, row) => n + row.words.size + 4, 0);
  const existing = index.entries.get(key);
  if (existing) {
    index.entries.delete(key);
    index.size -= existing.size;
  }
  if (size > maxUnits) return;
  while (index.size + size > maxUnits) {
    const oldest = index.entries.entries().next().value;
    if (!oldest) break;
    index.entries.delete(oldest[0]);
    index.size -= oldest[1].size;
  }
  index.entries.set(key, {
    version,
    expires: Date.now() + 15 * 60_000,
    size,
    rows,
  });
  index.size += size;
}
