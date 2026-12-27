/**
 * Run from website. Removes only finished agent_events (completed, failed or
 * canceled) older than a cutoff. Pending and processing events are never
 * touched. Defaults to a read-only count; deleting needs --delete.
 *
 *   npx tsx scripts/cleanup-agent-events.ts --older-than-days=30
 *   npx tsx scripts/cleanup-agent-events.ts --older-than-days=30 --delete
 */
import { loadEnvConfig } from "@next/env";

const FINISHED = ["completed", "failed", "canceled"] as const;

async function main() {
  loadEnvConfig(process.cwd());
  const args = process.argv.slice(2);
  const days = Number(args.find((arg) => arg.startsWith("--older-than-days="))?.slice(18));
  if (!Number.isFinite(days) || days < 1) throw new Error("Use --older-than-days=<1 or more>.");
  const remove = args.includes("--delete");
  const { adminDb, default: firebaseAdmin } = await import("../src/lib/firebase/admin");
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const collection = adminDb.collection("agent_events");

  // Single-field queries only (no composite index needed); the age filter runs here.
  const counts: Record<string, number> = {};
  const eligible: Record<string, string[]> = {};
  for (const status of ["pending", "processing", ...FINISHED]) {
    const snapshot = await collection.where("status", "==", status).select("created_at").get();
    counts[status] = snapshot.size;
    if ((FINISHED as readonly string[]).includes(status)) {
      eligible[status] = snapshot.docs
        .filter((doc) => {
          const created = doc.get("created_at");
          return typeof created === "string" && created < cutoff;
        })
        .map((doc) => doc.id);
    }
  }
  const eligibleTotal = Object.values(eligible).reduce((sum, ids) => sum + ids.length, 0);
  console.log(JSON.stringify({
    project: firebaseAdmin.app().options.projectId,
    cutoff,
    mode: remove ? "delete" : "read_only",
    totals_by_status: counts,
    eligible_for_delete: Object.fromEntries(Object.entries(eligible).map(([k, v]) => [k, v.length])),
    eligible_total: eligibleTotal,
  }, null, 2));
  if (!remove) return;

  let deleted = 0;
  for (const ids of Object.values(eligible)) {
    for (let i = 0; i < ids.length; i += 400) {
      const batch = adminDb.batch();
      ids.slice(i, i + 400).forEach((id) => batch.delete(collection.doc(id)));
      await batch.commit();
      deleted += Math.min(400, ids.length - i);
    }
  }
  console.log(JSON.stringify({ deleted }));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
