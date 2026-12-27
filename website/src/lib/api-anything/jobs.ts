import { createHash, randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import { z } from "zod";

import { awaitQueryMatch } from "@/lib/firebase/await-query";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { DESKTOP_POLL_WAIT_MS } from "./desktop-worker";
import { WEB_API_OP_NAME, WEB_API_SITE_NAME, WebApiError } from "./spec";

/**
 * Work only the owner's desktop app can do: a call through a real browser
 * (tiers 2 and 3, self-repair), scouting and teaching a site, and signing in
 * through a visible window. Chat, Maria and workers all run on the hosted
 * backend, so a tool queues a job here and waits; the desktop window
 * long-polls for jobs, runs API Anything locally and posts the result back.
 */

const SITE = z.string().trim().toLowerCase().regex(WEB_API_SITE_NAME);
const OP = z.string().trim().regex(WEB_API_OP_NAME);
const HTTPS_URL = z
  .string()
  .trim()
  .max(2_000)
  .refine((value) => {
    try {
      return new URL(value.replace(/\{[A-Za-z0-9_]+\}/g, "x")).protocol === "https:";
    } catch {
      return false;
    }
  }, "Use a full https:// address.");
const ARG_VALUES = z.record(z.string().regex(/^[A-Za-z0-9_]{1,64}$/), z.string().max(500)).refine(
  (value) => Object.keys(value).length <= 20,
  "At most 20 arguments."
);
const STEP = z.object({
  action: z.enum(["click", "fill", "press", "wait", "goto"]),
  selector: z.string().max(500).optional(),
  value: z.string().max(2_000).optional(),
  ms: z.number().int().min(0).max(30_000).optional(),
});

export const webApiJobInputSchemas = {
  call: z.object({
    site: SITE,
    op: OP,
    args: z.record(z.string().regex(/^[A-Za-z0-9_]{1,64}$/), z.unknown()).default({}),
  }),
  scout: z.object({
    url: HTTPS_URL,
    examples: ARG_VALUES.optional(),
    softFrom: HTTPS_URL.optional(),
    steps: z.array(STEP).max(20).optional(),
  }),
  teach: z.object({
    site: SITE,
    op: OP,
    trigger: HTTPS_URL,
    example: ARG_VALUES,
    example2: ARG_VALUES.optional(),
    match: z
      .object({
        method: z.string().max(10).optional(),
        host: z.string().max(253).optional(),
        path: z.string().max(500).optional(),
        operationName: z.string().max(200).optional(),
      })
      .optional(),
    extract: z.string().max(500).optional(),
    pick: z.array(z.string().max(300)).max(40).optional(),
    html: z
      .object({
        items: z.string().max(500),
        fields: z.record(z.string().max(64), z.string().max(500)),
      })
      .optional(),
    embedded: z.string().max(1_000).optional(),
    description: z.string().max(1_000).optional(),
    softFrom: HTTPS_URL.optional(),
    steps: z.array(STEP).max(20).optional(),
    fromCapture: z.string().regex(/^[a-z0-9]{4,40}$/).optional(),
    fromCapture2: z.string().regex(/^[a-z0-9]{4,40}$/).optional(),
    pickRequest: z.number().int().min(0).max(10_000).optional(),
  }),
  verify: z.object({ site: SITE }),
  login: z.object({ site: SITE }),
} as const;

export type WebApiJobKind = keyof typeof webApiJobInputSchemas;
export type WebApiJobInput<K extends WebApiJobKind> = z.infer<(typeof webApiJobInputSchemas)[K]>;

/** How long a tool waits for the desktop to finish each kind of job. */
export const WEB_API_JOB_TIMEOUT_MS: Record<WebApiJobKind, number> = {
  call: 75_000,
  scout: 120_000,
  teach: 180_000,
  verify: 240_000,
  // A person signs in, then closes the window.
  login: 270_000,
};

/** A queued job the desktop has not picked up by then is withdrawn. */
const CLAIM_GRACE_MS = 15_000;
export { DESKTOP_POLL_WAIT_MS };
/** The desktop long-polls back to back (~50 s each); it counts as online for a while after each poll. */
export const DESKTOP_ONLINE_WINDOW_MS = 90_000;
const MAX_RESULT_BYTES = 600 * 1024;

export type WebApiJobStatus = "queued" | "running" | "done" | "failed" | "expired";

export type WebApiJobRecord = {
  user_id: string;
  kind: WebApiJobKind;
  input: Record<string, unknown>;
  status: WebApiJobStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  claimed_at: string | null;
  finished_at: string | null;
  expires_at: string;
};

export type WebApiDesktopRecord = {
  user_id: string;
  last_seen_at: string;
  platform: string | null;
  app_version: string | null;
};

type Clock = { now?: () => number; sleep?: (ms: number) => Promise<void> };

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function jobs(db: Firestore) {
  return db.collection(COLLECTIONS.WEB_API_JOBS);
}

function desktopRef(db: Firestore, userId: string) {
  return db
    .collection(COLLECTIONS.WEB_API_DESKTOPS)
    .doc(`wapid_${createHash("sha256").update(userId).digest("hex")}`);
}

function owned(data: unknown, userId: string): WebApiJobRecord | null {
  if (!data || typeof data !== "object") return null;
  const record = data as WebApiJobRecord;
  return record.user_id === userId ? record : null;
}

export function parseWebApiJobInput<K extends WebApiJobKind>(kind: K, input: unknown): WebApiJobInput<K> {
  const parsed = webApiJobInputSchemas[kind].safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new WebApiError(`${issue?.path.join(".") || kind}: ${issue?.message ?? "invalid input"}`);
  }
  return parsed.data as WebApiJobInput<K>;
}

export async function recordDesktopSeen(
  db: Firestore,
  userId: string,
  details: { platform?: string | null; appVersion?: string | null } = {},
  now = Date.now()
) {
  const record: WebApiDesktopRecord = {
    user_id: userId,
    last_seen_at: new Date(now).toISOString(),
    platform: details.platform?.slice(0, 32) ?? null,
    app_version: details.appVersion?.slice(0, 32) ?? null,
  };
  await desktopRef(db, userId).set(record);
}

export async function isWebApiDesktopOnline(db: Firestore, userId: string, now = Date.now()) {
  const snapshot = await desktopRef(db, userId).get();
  const data = snapshot.data() as WebApiDesktopRecord | undefined;
  if (!data || data.user_id !== userId) return false;
  const seen = Date.parse(data.last_seen_at);
  return Number.isFinite(seen) && now - seen <= DESKTOP_ONLINE_WINDOW_MS;
}

export async function enqueueWebApiJob<K extends WebApiJobKind>(
  db: Firestore,
  userId: string,
  kind: K,
  input: WebApiJobInput<K>,
  now = Date.now()
): Promise<string> {
  const id = `wapij_${randomBytes(12).toString("hex")}`;
  const record: WebApiJobRecord = {
    user_id: userId,
    kind,
    input: input as Record<string, unknown>,
    status: "queued",
    result: null,
    error: null,
    created_at: new Date(now).toISOString(),
    claimed_at: null,
    finished_at: null,
    expires_at: new Date(now + WEB_API_JOB_TIMEOUT_MS[kind]).toISOString(),
  };
  await jobs(db).doc(id).set(record);
  return id;
}

export type WebApiJobOutcome =
  | { status: "done" | "failed"; result: Record<string, unknown> | null; error: string | null }
  | { status: "not_picked_up" | "timed_out" };

/**
 * Waits for a job to finish, then deletes it: a finished job's only reader is
 * the tool that queued it. A job the desktop never claims is withdrawn after
 * a short grace period, so a closed app costs seconds, not minutes.
 */
export async function waitForWebApiJob(
  db: Firestore,
  userId: string,
  jobId: string,
  options: Clock & { pollMs?: number } = {}
): Promise<WebApiJobOutcome> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const pollMs = options.pollMs ?? 1_000;
  const ref = jobs(db).doc(jobId);

  for (;;) {
    const snapshot = await ref.get();
    const job = snapshot.exists ? owned(snapshot.data(), userId) : null;
    if (!job) return { status: "timed_out" };

    if (job.status === "done" || job.status === "failed") {
      await ref.delete();
      return { status: job.status, result: job.result, error: job.error };
    }

    const elapsed = now() - Date.parse(job.created_at);
    const unclaimed = job.status === "queued" && elapsed > CLAIM_GRACE_MS;
    const expired = now() > Date.parse(job.expires_at);
    if (unclaimed || expired || job.status === "expired") {
      // Withdraw it; a desktop that claims or finishes it later finds nothing.
      await ref.delete();
      return { status: job.status === "queued" ? "not_picked_up" : "timed_out" };
    }
    await sleep(pollMs);
  }
}

/** What the desktop receives: the job plus the site's current spec and session to run it with. */
export type ClaimedWebApiJob = { id: string; kind: WebApiJobKind; input: Record<string, unknown> };

/**
 * The desktop's long poll: records that it is online, then claims the oldest
 * live job for this owner, waiting up to `waitMs` for one to arrive. It waits
 * on a listener rather than re-querying, so an idle poll costs about one read.
 */
export async function claimNextWebApiJob(
  db: Firestore,
  userId: string,
  options: Clock & { waitMs?: number; platform?: string | null; appVersion?: string | null } = {}
): Promise<ClaimedWebApiJob | null> {
  const now = options.now ?? Date.now;
  const waitMs = Math.min(Math.max(options.waitMs ?? DESKTOP_POLL_WAIT_MS, 0), DESKTOP_POLL_WAIT_MS);
  await recordDesktopSeen(db, userId, { platform: options.platform, appVersion: options.appVersion }, now());

  // Equality filters only: no composite index, and finished jobs are never read.
  const queued = jobs(db).where("user_id", "==", userId).where("status", "==", "queued").limit(25);
  return awaitQueryMatch(queued, waitMs, async (docs) => {
    const candidates = docs
      .map((doc) => ({ id: doc.id, job: owned(doc.data(), userId) }))
      .filter((entry): entry is { id: string; job: WebApiJobRecord } =>
        entry.job !== null && entry.job.status === "queued" && Date.parse(entry.job.expires_at) > now()
      )
      .sort((a, b) => a.job.created_at.localeCompare(b.job.created_at));

    for (const candidate of candidates) {
      const claimed = await db.runTransaction(async (tx) => {
        const ref = jobs(db).doc(candidate.id);
        const fresh = await tx.get(ref);
        const job = fresh.exists ? owned(fresh.data(), userId) : null;
        if (!job || job.status !== "queued") return null;
        tx.set(ref, { status: "running", claimed_at: new Date(now()).toISOString() }, { merge: true });
        return job;
      });
      if (claimed) return { id: candidate.id, kind: claimed.kind, input: claimed.input };
    }
    return null;
  });
}

function capResult(result: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!result) return null;
  const text = JSON.stringify(result);
  if (Buffer.byteLength(text) <= MAX_RESULT_BYTES) return result;
  const { data: _data, ...rest } = result;
  return { ...rest, data: null, truncated: "The result was too large to return; narrow the request." };
}

/** A job this owner's desktop claimed and has not finished, or null. */
export async function getRunningWebApiJob(db: Firestore, userId: string, jobId: string) {
  if (!/^wapij_[a-f0-9]{24}$/.test(jobId)) return null;
  const snapshot = await jobs(db).doc(jobId).get();
  const job = snapshot.exists ? owned(snapshot.data(), userId) : null;
  return job && job.status === "running" ? job : null;
}

/** Records a running job's outcome; false when the job is gone or not this owner's. */
export async function finishWebApiJob(
  db: Firestore,
  userId: string,
  jobId: string,
  outcome: { ok: boolean; result?: Record<string, unknown> | null; error?: string | null },
  now = Date.now()
): Promise<{ kind: WebApiJobKind; input: Record<string, unknown> } | null> {
  if (!/^wapij_[a-f0-9]{24}$/.test(jobId)) return null;
  const ref = jobs(db).doc(jobId);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(ref);
    const job = snapshot.exists ? owned(snapshot.data(), userId) : null;
    if (!job || job.status !== "running") return null;
    tx.set(
      ref,
      {
        status: outcome.ok ? "done" : "failed",
        result: capResult(outcome.result ?? null),
        error: outcome.error ? outcome.error.slice(0, 2_000) : null,
        finished_at: new Date(now).toISOString(),
      },
      { merge: true }
    );
    return { kind: job.kind, input: job.input };
  });
}
