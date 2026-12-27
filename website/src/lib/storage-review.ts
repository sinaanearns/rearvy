import { hasCredentialLikeText } from "./sensitive-memory";
import { isTaskOrLogText, normalizeMemoryContent } from "./memory-store";

export type MemoryReviewRecord = { id: string; data: Record<string, unknown> };
export type MemoryReviewCandidate = { id: string; reason: "execution_log" | "duplicate" | "credential_review"; archive: boolean };

/** Conservative cleanup: no model decides that a business fact is unimportant. */
export function reviewStoredMemories(records: MemoryReviewRecord[]): MemoryReviewCandidate[] {
  const seen = new Set<string>();
  const candidates: MemoryReviewCandidate[] = [];
  const ordered = [...records].sort((a, b) => Number(b.data.importance ?? 0) - Number(a.data.importance ?? 0) || a.id.localeCompare(b.id));
  for (const { id, data } of ordered) {
    if (data.is_active === false || typeof data.content !== "string" || !data.content.trim()) continue;
    if (hasCredentialLikeText(data.content)) {
      candidates.push({ id, reason: "credential_review", archive: false });
      continue;
    }
    const explicit = Array.isArray(data.tags) && data.tags.includes("explicit-memory");
    if (isTaskOrLogText(data.content) && !explicit) {
      candidates.push({ id, reason: "execution_log", archive: true });
      continue;
    }
    const key = JSON.stringify([data.user_id, data.project_id ?? null, data.memory_type ?? null, normalizeMemoryContent(data.content)]);
    if (seen.has(key) && !explicit) candidates.push({ id, reason: "duplicate", archive: false });
    else seen.add(key);
  }
  return candidates;
}
