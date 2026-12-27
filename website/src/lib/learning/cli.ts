import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import type { Firestore } from "firebase-admin/firestore";

import { subjectHash } from "@/lib/data-lifecycle/receipts";
import { buildRearvyDataset, exportCompanyDataset, learningStatus, toJsonl, type Audience, type Manifest } from "./export";

/**
 * What the training folder is fed with. Two commands, both file based so the Python side needs no database access:
 *
 *   export  writes train.jsonl and manifest.json for one company (or for Rearvy's own set)
 *   status  re-checks a manifest against what still exists and writes status.json (the revoked example hashes)
 *
 * Output goes under one folder per company (named by a salted hash, never the company id), which is git-ignored.
 */

export type CliArgs = { command: "export" | "status"; tenant?: string; audience?: Audience; rearvy?: boolean; out: string; manifest?: string };

export function parseArgs(argv: readonly string[]): CliArgs {
  const [command, ...rest] = argv;
  if (command !== "export" && command !== "status") throw new Error("Usage: export --tenant <id> [--audience staff|public|owner] | export --rearvy | status --tenant <id> --manifest <file>  [--out <dir>]");
  const args: CliArgs = { command, out: "../training/data" };
  for (let index = 0; index < rest.length; index += 1) {
    const flag = rest[index];
    if (flag === "--rearvy") args.rearvy = true;
    else if (flag === "--tenant") args.tenant = rest[++index];
    else if (flag === "--audience") args.audience = rest[++index] as Audience;
    else if (flag === "--out") args.out = rest[++index];
    else if (flag === "--manifest") args.manifest = rest[++index];
    else throw new Error(`Unknown option ${flag}`);
  }
  if (args.audience && !["owner", "staff", "public"].includes(args.audience)) throw new Error("--audience must be owner, staff or public.");
  return args;
}

async function write(dir: string, rows: string, manifest: Manifest) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "train.jsonl"), rows, "utf8");
  await writeFile(path.join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}

export async function runLearningCommand(db: Firestore, args: CliArgs): Promise<{ dir: string; message: string }> {
  if (args.command === "export" && args.rearvy) {
    const { rows, manifest } = buildRearvyDataset();
    const dir = path.join(args.out, "rearvy");
    await write(dir, toJsonl(rows), manifest);
    return { dir, message: `Wrote ${rows.length} Rearvy product examples to ${dir}` };
  }
  if (!args.tenant) throw new Error("--tenant is required.");
  if (args.command === "export") {
    const audience = args.audience ?? "staff";
    const { rows, manifest } = await exportCompanyDataset(db, args.tenant, { audience });
    const dir = path.join(args.out, manifest.tenant_hash ?? subjectHash(args.tenant, "tenant"), audience);
    await write(dir, toJsonl(rows), manifest);
    return { dir, message: `Wrote ${rows.length} approved examples to ${dir}` };
  }
  if (!args.manifest) throw new Error("--manifest is required for status.");
  const manifest = JSON.parse(await readFile(args.manifest, "utf8")) as Manifest;
  const status = await learningStatus(db, args.tenant, manifest);
  const dir = path.dirname(args.manifest);
  await writeFile(path.join(dir, "status.json"), `${JSON.stringify(status, null, 2)}\n`, "utf8");
  return { dir, message: `${status.revoked_hashes.length} of ${manifest.example_hashes.length} examples revoked; consent ${status.consent_enabled ? "on" : "OFF"}. Wrote ${path.join(dir, "status.json")}` };
}
