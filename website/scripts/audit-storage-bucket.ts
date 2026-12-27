/**
 * Run from website. Read-only: summarises what is stored in the Firebase Storage
 * bucket (file count and size per top-level folder, oldest and newest upload).
 * It lists object metadata only and never downloads, changes or deletes a file.
 *
 *   npx tsx scripts/audit-storage-bucket.ts
 */
import { loadEnvConfig } from "@next/env";

const MAX_FILES = 50_000;

type Group = { files: number; bytes: number; oldest: string; newest: string; sample: string[] };

async function main() {
  loadEnvConfig(process.cwd());
  const { adminStorage, default: firebaseAdmin } = await import("../src/lib/firebase/admin");
  const bucket = adminStorage.bucket();
  const groups = new Map<string, Group>();
  let total = 0;
  let totalBytes = 0;
  let truncated = false;
  let pageToken: string | undefined;

  do {
    const [files, next] = (await bucket.getFiles({ autoPaginate: false, maxResults: 1000, pageToken })) as unknown as [
      Array<{ name: string; metadata: { size?: string; timeCreated?: string } }>,
      { pageToken?: string } | null,
    ];
    for (const file of files) {
      const top = file.name.includes("/") ? file.name.split("/")[0] : "(root)";
      const size = Number(file.metadata.size ?? 0) || 0;
      const created = file.metadata.timeCreated ?? "";
      const group = groups.get(top) ?? { files: 0, bytes: 0, oldest: "", newest: "", sample: [] };
      group.files += 1;
      group.bytes += size;
      if (created && (!group.oldest || created < group.oldest)) group.oldest = created;
      if (created && created > group.newest) group.newest = created;
      // Only the shape of a path is shown, never a user id or file name.
      if (group.sample.length < 2) group.sample.push(file.name.split("/").slice(0, 3).map((part, i) => (i === 0 ? part : part.replace(/[A-Za-z0-9_-]{20,}/g, "<id>"))).join("/"));
      groups.set(top, group);
      total += 1;
      totalBytes += size;
    }
    pageToken = next?.pageToken;
    if (total >= MAX_FILES) { truncated = Boolean(pageToken); break; }
  } while (pageToken);

  const rows = [...groups.entries()]
    .sort((a, b) => b[1].bytes - a[1].bytes)
    .map(([folder, g]) => ({ folder, files: g.files, megabytes: Math.round((g.bytes / 1_048_576) * 100) / 100, oldest: g.oldest, newest: g.newest, path_shape: g.sample }));
  console.log(JSON.stringify({
    project: firebaseAdmin.app().options.projectId,
    bucket: bucket.name,
    mode: "read_only",
    total_files: total,
    total_megabytes: Math.round((totalBytes / 1_048_576) * 100) / 100,
    truncated,
    folders: rows,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
