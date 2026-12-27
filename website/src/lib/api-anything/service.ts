import type { Firestore } from "firebase-admin/firestore";

import { resolvePublicAddress } from "@/lib/flows/http";
import { createServerLogger } from "@/lib/server-logger";
import { loadBundledWebApiSites } from "./bundled";
import { cloudCallWebApi } from "./cloud-call";
import {
  WEB_API_JOB_TIMEOUT_MS,
  enqueueWebApiJob,
  isWebApiDesktopOnline,
  parseWebApiJobInput,
  waitForWebApiJob,
  type WebApiJobInput,
  type WebApiJobKind,
} from "./jobs";
import {
  WebApiError,
  normalizeWebApiOperationName,
  normalizeWebApiSiteName,
  webApiCallResultSchema,
  type WebApiCallResult,
  type WebApiOperation,
  type WebApiSite,
} from "./spec";
import {
  getWebApiSiteRecord,
  learnedSpecOf,
  listWebApiSiteRecords,
  reserveWebApiCallSlot,
  sessionTextOf,
  syncWebApiSite,
  type WebApiSiteRecord,
} from "./store";

const log = createServerLogger("WebApis");

/**
 * Website APIs for chat, Maria and workers. A call runs on the hosted backend
 * first (plain HTTP, no browser). When the site needs a real browser, has
 * changed, or wants a fresh sign-in, the call moves to the owner's desktop
 * app if it is open, which can climb API Anything's whole ladder and repair
 * the operation. Teaching, scouting, verifying and signing in are desktop
 * work. Writes are never enabled.
 */

export type WebApiDeps = {
  cloudCall?: typeof cloudCallWebApi;
  sleep?: (ms: number) => Promise<void>;
  assertPublicUrl?: (url: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** For tests: the bundled sites directory. */
  bundledSitesDir?: string;
};

/**
 * HTTPS, no embedded credentials, and a host that is neither a private name
 * nor resolves to a private address. API Anything follows redirects itself,
 * so a public site redirecting inward remains a residual risk, as for other
 * owner-supplied URLs.
 */
async function assertPublicHttpsUrl(rawUrl: string): Promise<{ ok: true } | { ok: false; reason: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "its request address is not a valid URL." };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "its request address is not HTTPS." };
  if (url.username || url.password) return { ok: false, reason: "its request address embeds credentials." };
  try {
    await resolvePublicAddress(url.hostname);
    return { ok: true };
  } catch {
    return { ok: false, reason: "its request address is private or could not be looked up." };
  }
}

type ResolvedSite = {
  spec: WebApiSite;
  source: "bundled" | "learned";
  notes: string | null;
  record: WebApiSiteRecord | null;
};

async function resolveSite(db: Firestore, userId: string, siteName: string, deps: WebApiDeps): Promise<ResolvedSite | null> {
  const site = normalizeWebApiSiteName(siteName);
  const [record, bundled] = await Promise.all([
    getWebApiSiteRecord(db, userId, site),
    loadBundledWebApiSites(deps.bundledSitesDir),
  ]);
  const learned = learnedSpecOf(record);
  const shipped = bundled.get(site) ?? null;
  if (learned) return { spec: learned, source: "learned", notes: shipped?.notes ?? null, record };
  if (shipped) return { spec: shipped.spec, source: "bundled", notes: shipped.notes, record };
  return null;
}

function readOperations(spec: WebApiSite) {
  // Writes are never callable, so they are not offered.
  return spec.operations.filter((operation) => operation.readOnly !== false);
}

export type WebApiSiteSummary = {
  site: string;
  name: string;
  description: string | null;
  source: "bundled" | "learned";
  operations: string[];
  signedIn: boolean;
};

export async function listWebApiSites(db: Firestore, userId: string, deps: WebApiDeps = {}): Promise<WebApiSiteSummary[]> {
  const [records, bundled] = await Promise.all([
    listWebApiSiteRecords(db, userId),
    loadBundledWebApiSites(deps.bundledSitesDir),
  ]);
  const byName = new Map<string, WebApiSiteSummary>();
  for (const { spec } of bundled.values()) {
    byName.set(spec.name, {
      site: spec.name,
      name: spec.displayName ?? spec.name,
      description: spec.description ?? null,
      source: "bundled",
      operations: readOperations(spec).map((operation) => operation.name),
      signedIn: false,
    });
  }
  for (const record of records) {
    const learned = learnedSpecOf(record);
    const existing = byName.get(record.site);
    if (learned) {
      byName.set(record.site, {
        site: learned.name,
        name: learned.displayName ?? learned.name,
        description: learned.description ?? null,
        source: "learned",
        operations: readOperations(learned).map((operation) => operation.name),
        signedIn: record.logged_in,
      });
    } else if (existing) {
      existing.signedIn = record.logged_in;
    }
  }
  return [...byName.values()].sort((a, b) => a.site.localeCompare(b.site));
}

function describeOperation(operation: WebApiOperation) {
  return {
    op: operation.name,
    description: operation.description ?? null,
    params: operation.params.map((param) => ({
      name: param.name,
      type: param.type ?? "string",
      required: param.required !== false,
      hint: param.hint ?? null,
      example: param.example ?? null,
      description: param.description ?? null,
    })),
    needsBrowser: (operation.minTier ?? 1) > 1,
    needsSignIn: operation.learnedLoggedIn === true,
  };
}

export async function listWebApiOperations(db: Firestore, userId: string, siteName: string, deps: WebApiDeps = {}) {
  const resolved = await resolveSite(db, userId, siteName, deps);
  if (!resolved) throw new WebApiError(`No web API is known for "${siteName}". Use webApiListSites, or teach the site with webApiTeach.`, 404);
  return {
    site: resolved.spec.name,
    name: resolved.spec.displayName ?? resolved.spec.name,
    baseUrl: resolved.spec.baseUrl,
    source: resolved.source,
    signedIn: resolved.record?.logged_in ?? false,
    notes: resolved.notes,
    operations: readOperations(resolved.spec).map(describeOperation),
  };
}

export type WebApiCallResponse = WebApiCallResult & {
  site: string;
  op: string;
  ranOn: "cloud" | "desktop" | null;
  /** What to do next, in terms of Rearvy's tools (never API Anything's CLI). */
  next?: string;
  cloudAttempt?: { class: string; reason?: string };
};

/** A failure class answered on the hosted backend that the desktop can do better at. */
const DESKTOP_CAN_HELP = new Set(["blocked", "drift", "auth"]);

function guidance(result: WebApiCallResult, site: string, ranOn: "cloud" | "desktop" | null, desktopOnline: boolean): string | undefined {
  if (result.ok) return undefined;
  switch (result.class) {
    case "auth":
      return `Sign-in needed. Call webApiLogin with site "${site}": the owner signs in once in a window on their desktop. Then retry once.`;
    case "blocked":
    case "drift":
      if (ranOn === "desktop") {
        return result.class === "drift"
          ? `The site changed and the automatic repair did not work. Re-teach this operation with webApiTeach, or use the browser tools.`
          : `The site challenged a real browser too (often a CAPTCHA). Ask the owner to open the site once in the desktop app, or use the browser tools.`;
      }
      return desktopOnline
        ? undefined
        : `This call needs a real browser${result.class === "drift" ? " to repair itself" : ""}. Ask the owner to open the Rearvy desktop app, then retry once; meanwhile, use the browser tools.`;
    case "rate":
      return "The site is limiting requests. Wait before calling it again; do not retry right away.";
    case "input":
      return "Check the arguments against webApiListOperations and retry with corrected values.";
    case "refused":
      return "This operation changes data on the site; Rearvy only runs read operations.";
    default:
      return undefined;
  }
}

async function runOnDesktop<K extends WebApiJobKind>(
  db: Firestore,
  userId: string,
  kind: K,
  input: WebApiJobInput<K>,
  deps: WebApiDeps
): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; error: string }> {
  const jobId = await enqueueWebApiJob(db, userId, kind, input);
  const outcome = await waitForWebApiJob(db, userId, jobId, { sleep: deps.sleep });
  if (outcome.status === "not_picked_up") {
    return { ok: false, error: "The Rearvy desktop app did not pick up the request. Ask the owner to open it (signed in), then retry." };
  }
  if (outcome.status === "timed_out") {
    return {
      ok: false,
      error: `The desktop app did not finish within ${Math.round(WEB_API_JOB_TIMEOUT_MS[kind] / 1000)} seconds.`,
    };
  }
  if (outcome.status !== "done" || !outcome.result) {
    return { ok: false, error: (outcome.status === "failed" && outcome.error) || "The desktop app could not run the request." };
  }
  return { ok: true, result: outcome.result };
}

export async function callWebApi(
  db: Firestore,
  userId: string,
  request: { site: string; op: string; args?: Record<string, unknown> },
  deps: WebApiDeps = {}
): Promise<WebApiCallResponse> {
  const site = normalizeWebApiSiteName(request.site);
  const op = normalizeWebApiOperationName(request.op);
  const args = request.args ?? {};

  const resolved = await resolveSite(db, userId, site, deps);
  if (!resolved) {
    return {
      ok: false,
      class: "input",
      site,
      op,
      ranOn: null,
      reason: `No web API is known for "${site}".`,
      next: "Use webApiListSites to see the sites, or teach this one with webApiTeach.",
    };
  }
  const operation = resolved.spec.operations.find((candidate) => candidate.name === op);
  if (!operation) {
    return {
      ok: false,
      class: "input",
      site,
      op,
      ranOn: null,
      reason: `${resolved.spec.name} has no operation "${op}".`,
      next: "Use webApiListOperations to see what this site offers.",
    };
  }
  if (operation.readOnly === false) {
    const result: WebApiCallResult = { ok: false, class: "refused", reason: `${op} changes data on the site.` };
    return { ...result, site, op, ranOn: null, next: guidance(result, site, null, false) };
  }

  const desktopOnline = await isWebApiDesktopOnline(db, userId);
  const desktopCall = async (cloudAttempt?: { class: string; reason?: string }): Promise<WebApiCallResponse> => {
    const job = await runOnDesktop(db, userId, "call", parseWebApiJobInput("call", { site, op, args }), deps);
    if (!job.ok) {
      return { ok: false, class: "error", site, op, ranOn: "desktop", reason: job.error, cloudAttempt };
    }
    const parsed = webApiCallResultSchema.safeParse(job.result);
    const result: WebApiCallResult = parsed.success
      ? parsed.data
      : { ok: false, class: "error", reason: "The desktop app answered with something unreadable." };
    return { ...result, site, op, ranOn: "desktop", next: guidance(result, site, "desktop", true), cloudAttempt };
  };

  // An operation learned as needing a real browser (a per-request signature) skips the cloud.
  if ((operation.minTier ?? 1) > 1) {
    if (desktopOnline) return desktopCall();
    const result: WebApiCallResult = {
      ok: false,
      class: "blocked",
      reason: `${resolved.spec.name}.${op} needs a real browser, and the desktop app is not open.`,
    };
    return { ...result, site, op, ranOn: null, next: guidance(result, site, "cloud", false) };
  }

  // A learned spec comes from the owner's desktop, which they control: the
  // hosted backend only sends it to a public HTTPS address.
  if (resolved.source === "learned") {
    const requestUrl = (operation as { request?: { url?: unknown } }).request?.url;
    const verdict =
      typeof requestUrl === "string"
        ? await (deps.assertPublicUrl ?? assertPublicHttpsUrl)(requestUrl)
        : { ok: false as const, reason: "The operation has no request address." };
    if (!verdict.ok) {
      if (desktopOnline) return desktopCall();
      const result: WebApiCallResult = {
        ok: false,
        class: "refused",
        reason: `${resolved.spec.name}.${op} can only run on the desktop app: ${verdict.reason}`,
      };
      return { ...result, site, op, ranOn: null, next: "Ask the owner to open the Rearvy desktop app, then retry once." };
    }
  }

  const waitMs = await reserveWebApiCallSlot(db, userId, site);
  if (waitMs > 0) await (deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms))))(waitMs);

  const cloud = await (deps.cloudCall ?? cloudCallWebApi)({
    site,
    op,
    args,
    learnedSpec: resolved.source === "learned" ? resolved.spec : null,
    sessionText: sessionTextOf(resolved.record),
  });

  if (cloud.sessionText || cloud.healedSpec) {
    try {
      await syncWebApiSite(db, userId, { site, spec: cloud.healedSpec ?? undefined, sessionText: cloud.sessionText });
    } catch (error) {
      // The answer is still good; the next call just starts from the older state.
      log.warn("Could not save web API state after a cloud call", { site, error: error instanceof Error ? error.message : String(error) });
    }
  }

  if (!cloud.result.ok && DESKTOP_CAN_HELP.has(cloud.result.class) && desktopOnline) {
    return desktopCall({ class: cloud.result.class, reason: cloud.result.reason });
  }
  return {
    ...cloud.result,
    site,
    op,
    ranOn: "cloud",
    next: guidance(cloud.result, site, "cloud", desktopOnline),
  };
}

export type WebApiDesktopTaskResponse =
  | { ok: true; kind: WebApiJobKind; result: Record<string, unknown> }
  | { ok: false; kind: WebApiJobKind; error: string };

/** Scout, teach, verify or sign in: work that needs the owner's desktop app. */
export async function runWebApiDesktopTask<K extends Exclude<WebApiJobKind, "call">>(
  db: Firestore,
  userId: string,
  kind: K,
  rawInput: unknown,
  deps: WebApiDeps = {}
): Promise<WebApiDesktopTaskResponse> {
  const input = parseWebApiJobInput(kind, rawInput);
  if (!(await isWebApiDesktopOnline(db, userId))) {
    return {
      ok: false,
      kind,
      error: "This needs the Rearvy desktop app, which is not open. Ask the owner to open it (signed in), then retry.",
    };
  }
  const job = await runOnDesktop(db, userId, kind, input, deps);
  return job.ok ? { ok: true, kind, result: job.result } : { ok: false, kind, error: job.error };
}
