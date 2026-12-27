/** Run from website. Defaults to a bounded read-only report; never deletes data. */
import { loadEnvConfig } from "@next/env";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DIAGNOSTIC_RETENTION_DAYS } from "../src/lib/storage-policy";
import { reviewStoredMemories } from "../src/lib/storage-review";

async function main() {
  loadEnvConfig(process.cwd());
  const args = process.argv.slice(2);
  const email = args.find((arg) => arg.startsWith("--email="))?.slice(8);
  const output = args.find((arg) => arg.startsWith("--output="))?.slice(9);
  if (!email || !output) throw new Error("Use --email=<owner email> --output=<local report path>. Optional: --archive-noise (reversible memory archive only).");
  const { adminDb, adminAuth, default: firebaseAdmin } = await import("../src/lib/firebase/admin");
  let owner;
  if (email.includes("@")) owner = await adminAuth.getUserByEmail(email);
  else {
    const accounts = await adminAuth.listUsers(1000);
    // A short account name must resolve unambiguously; never guess an owner.
    if (accounts.pageToken) throw new Error("Use the complete email for this account.");
    const matches = accounts.users.filter((user) => user.email?.split("@")[0].toLowerCase() === email.toLowerCase() || user.displayName?.toLowerCase() === email.toLowerCase());
    if (matches.length !== 1) throw new Error("Use the complete email for this account.");
    owner = matches[0];
  }
  const now = new Date();
  const archive = args.includes("--archive-noise");
  const samples: Array<Record<string, unknown>> = [];
  const candidates: ReturnType<typeof reviewStoredMemories> = [];
  const errors: Array<{ collection: string; code: string }> = [];
  // A hard 101-document cap per collection keeps the review itself inexpensive.
  for (const collection of ["memories", ...Object.keys(DIAGNOSTIC_RETENTION_DAYS)]) {
    if (collection === "api_interaction_logs") {
      samples.push({ collection, skipped: "Key-hash scoped training records; cannot attribute to an owner by user_id." });
      continue;
    }
    try {
      const snapshot = await adminDb.collection(collection).where("user_id", "==", owner.uid).limit(101).get();
      const rows = snapshot.docs.slice(0, 100);
      if (collection === "memories") candidates.push(...reviewStoredMemories(rows.map((doc) => ({ id: doc.id, data: doc.data() }))));
      const days = DIAGNOSTIC_RETENTION_DAYS[collection as keyof typeof DIAGNOSTIC_RETENTION_DAYS];
      samples.push({
        collection, sampled: rows.length, truncated: snapshot.docs.length > 100,
        ...(collection === "memories" ? { active_states: {
          active: rows.filter((doc) => doc.data().is_active === true).length,
          archived: rows.filter((doc) => doc.data().is_active === false).length,
          legacy_unspecified: rows.filter((doc) => doc.data().is_active === undefined).length,
        } } : {}),
        expired_by_policy: days ? rows.filter((doc) => {
          const created = doc.data().created_at;
          return typeof created === "string" && Number.isFinite(Date.parse(created)) && Date.parse(created) + days * 86_400_000 < now.getTime();
        }).length : 0,
      });
    } catch (error) {
      errors.push({ collection, code: typeof error === "object" && error && "code" in error ? String(error.code) : "unavailable" });
    }
  }
  // Write the plan before mutations. No prompt, secret, cookie or document body
  // is copied into the report. Archive metadata keeps the source recoverable.
  const report = { project: firebaseAdmin.app().options.projectId, reviewed_at: now.toISOString(), mode: archive ? "archive_noise" : "read_only", samples, memory_candidates: candidates, errors, archived: [] as string[] };
  await writeFile(resolve(output), JSON.stringify(report, null, 2), "utf8");
  if (archive) {
    for (const candidate of candidates.filter((item) => item.archive)) {
      const ref = adminDb.collection("memories").doc(candidate.id);
      const archived = await adminDb.runTransaction(async (transaction) => {
        const current = await transaction.get(ref);
        const data = current.data();
        if (!data || data.user_id !== owner.uid || data.is_active === false || (Array.isArray(data.tags) && data.tags.includes("explicit-memory"))) return false;
        // A concurrently edited memory must be reviewed again, not archived.
        const fresh = reviewStoredMemories([{ id: current.id, data }]);
        if (candidate.reason === "execution_log" && !fresh.some((item) => item.reason === "execution_log")) return false;
        if (candidate.reason === "duplicate") return false; // Duplicate groups need a complete, stable review before archiving.
        transaction.set(ref, { is_active: false, cleanup_reason: candidate.reason, cleanup_archived_at: now.toISOString() }, { merge: true });
        return true;
      });
      if (archived) report.archived.push(candidate.id);
    }
    await writeFile(resolve(output), JSON.stringify(report, null, 2), "utf8");
  }
  console.log(JSON.stringify({ report: resolve(output), sampled: samples, candidates: candidates.length, archived: report.archived.length, errors }));
}

main().catch((error) => {
  console.error(error instanceof Error && error.message.startsWith("Use --email") ? error.message : "Storage review failed. Check local Firebase Admin access; no credentials or document contents were printed.");
  process.exitCode = 1;
});
