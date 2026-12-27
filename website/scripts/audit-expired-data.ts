/**
 * Run from website. Read-only: counts disposable diagnostics past their
 * retention window (lib/storage-policy) and finished agent runs/events older
 * than a cutoff. Never reads document bodies. Read-only unless --delete is
 * passed, which removes exactly the documents counted as expired.
 *
 *   npx tsx scripts/audit-expired-data.ts [--finished-days=30] [--delete]
 */
import { loadEnvConfig } from "@next/env";
import { DIAGNOSTIC_RETENTION_DAYS } from "../src/lib/storage-policy";

const MAX_SCAN = 20_000;

function toMillis(value: unknown): number | null {
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (value && typeof value === "object" && "toMillis" in value && typeof (value as { toMillis: unknown }).toMillis === "function") {
    return (value as { toMillis: () => number }).toMillis();
  }
  return null;
}

async function main() {
  loadEnvConfig(process.cwd());
  const args = process.argv.slice(2);
  const finishedDays = Number(args.find((arg) => arg.startsWith("--finished-days="))?.slice(16) ?? 30);
  const { adminDb, default: firebaseAdmin } = await import("../src/lib/firebase/admin");
  const now = Date.now();
  const remove = args.includes("--delete");

  const targets: Array<{ collection: string; days: number; statuses?: string[] }> = [
    ...Object.entries(DIAGNOSTIC_RETENTION_DAYS).map(([collection, days]) => ({ collection, days })),
    { collection: "agent_events", days: finishedDays, statuses: ["completed", "failed", "canceled"] },
    { collection: "agent_runs", days: finishedDays, statuses: ["completed", "failed", "canceled"] },
  ];

  const rows: Array<Record<string, unknown>> = [];
  for (const target of targets) {
    try {
      const ref = adminDb.collection(target.collection);
      const total = (await ref.count().get()).data().count;
      if (total > MAX_SCAN) {
        rows.push({ collection: target.collection, total, note: `over ${MAX_SCAN} documents; not scanned` });
        continue;
      }
      const snapshot = await ref.select("created_at", "status").get();
      const cutoff = now - target.days * 86_400_000;
      let expired = 0;
      let undated = 0;
      const expiredIds: string[] = [];
      for (const doc of snapshot.docs) {
        const created = toMillis(doc.get("created_at"));
        if (created === null) { undated += 1; continue; }
        if (created >= cutoff) continue;
        if (target.statuses && !target.statuses.includes(String(doc.get("status")))) continue;
        expired += 1;
        expiredIds.push(doc.id);
      }
      let deleted = 0;
      if (remove) {
        for (let i = 0; i < expiredIds.length; i += 400) {
          const batch = adminDb.batch();
          expiredIds.slice(i, i + 400).forEach((id) => batch.delete(ref.doc(id)));
          await batch.commit();
          deleted += Math.min(400, expiredIds.length - i);
        }
      }
      rows.push({
        collection: target.collection,
        total,
        keep_days: target.days,
        ...(target.statuses ? { only_status: target.statuses } : {}),
        expired,
        undated,
        ...(remove ? { deleted } : {}),
      });
    } catch (error) {
      rows.push({ collection: target.collection, error: typeof error === "object" && error && "code" in error ? String(error.code) : "unavailable" });
    }
  }
  console.log(JSON.stringify({ project: firebaseAdmin.app().options.projectId, mode: remove ? "delete" : "read_only", rows }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
