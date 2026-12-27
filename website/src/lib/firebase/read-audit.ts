import "server-only";
import * as admin from "firebase-admin";
import { createServerLogger } from "@/lib/server-logger";

/**
 * Finds out which code spends the Firestore read quota. Switched on with REARVY_FIRESTORE_READ_AUDIT=1, it counts
 * every document read the server makes (gets, queries, listeners, transactions), groups them by the first line of
 * the call stack inside `src/`, and logs the top callers once a minute. It changes no behaviour and reads nothing
 * itself; it is off unless asked for.
 */

const log = createServerLogger("FirestoreReadAudit");
const REPORT_INTERVAL_MS = 60_000;
const TOP = 8;

type Counts = Map<string, number>;
let installed = false;
let counts: Counts = new Map();
let since = Date.now();

function callSite(): string {
  const lines = new Error().stack?.split(/\r?\n/) ?? [];
  const frames: string[] = [];
  for (const line of lines.slice(2)) {
    if (/read-audit|node_modules|node:internal|\(<anonymous>\)/.test(line)) continue;
    // "at functionName (file:line:col)": keep the function and the last path parts, which survive bundling.
    const match = line.match(/at (?:async )?(.*?) \(?([^()\s]+?):(\d+):\d+\)?$/);
    if (!match) continue;
    const file = match[2].split(/[\\/]/).slice(-2).join("/");
    frames.push(`${match[1] || "(anonymous)"} ${file}:${match[3]}`);
    if (frames.length === 2) break;
  }
  return frames.length > 0 ? frames.join(" < ") : "(unknown)";
}

function add(count: number, site: string) {
  if (count <= 0) return;
  counts.set(site, (counts.get(site) ?? 0) + count);
}

function report() {
  if (counts.size === 0) return;
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  const seconds = Math.max(1, Math.round((Date.now() - since) / 1000));
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP).map(([site, reads]) => `${reads} ${site}`);
  // The callers go in the message itself: the dev log file drops structured extras, and the callers are the point.
  log.info(`Firestore reads in the last ${seconds}s: ${total} (about ${Math.round((total / seconds) * 3600)} an hour). Top: ${top.slice(0, 5).join(" | ")}`, { top });
  counts = new Map();
  since = Date.now();
}

type AnyFn = (...args: unknown[]) => unknown;

function wrapGet(proto: Record<string, unknown>, name: string, size: (result: unknown) => number) {
  const original = proto[name] as AnyFn | undefined;
  if (typeof original !== "function") return;
  proto[name] = function patched(this: unknown, ...args: unknown[]) {
    const site = callSite();
    const result = original.apply(this, args);
    if (result && typeof (result as Promise<unknown>).then === "function") {
      (result as Promise<unknown>).then((value) => add(size(value), site)).catch(() => undefined);
    }
    return result;
  };
}

function wrapListen(proto: Record<string, unknown>) {
  const original = proto.onSnapshot as AnyFn | undefined;
  if (typeof original !== "function") return;
  proto.onSnapshot = function patched(this: unknown, ...args: unknown[]) {
    const site = `${callSite()} (listener)`;
    let first = true;
    const wrapped = args.map((arg, index) => {
      if (index !== 0 || typeof arg !== "function") return arg;
      return (snapshot: { size?: number; docChanges?: () => unknown[]; exists?: boolean }) => {
        if (first) add(typeof snapshot?.size === "number" ? snapshot.size : snapshot?.exists === false ? 0 : 1, site);
        else add(typeof snapshot?.docChanges === "function" ? snapshot.docChanges().length : 1, site);
        first = false;
        return (arg as AnyFn)(snapshot);
      };
    });
    return original.apply(this, wrapped);
  };
}

export function installFirestoreReadAudit() {
  if (installed) return;
  installed = true;
  // Taken from firebase-admin itself so these are the very classes the app's Firestore uses.
  const { DocumentReference, Firestore, Query, Transaction } = admin.firestore;
  const docSize = (value: unknown) => ((value as { exists?: boolean })?.exists === false ? 0 : 1);
  const querySize = (value: unknown) => (typeof (value as { size?: number })?.size === "number" ? (value as { size: number }).size : 1);
  wrapGet(DocumentReference.prototype as unknown as Record<string, unknown>, "get", docSize);
  wrapGet(Query.prototype as unknown as Record<string, unknown>, "get", querySize);
  wrapGet(Firestore.prototype as unknown as Record<string, unknown>, "getAll", (value) => (Array.isArray(value) ? value.length : 1));
  wrapGet(Transaction.prototype as unknown as Record<string, unknown>, "get", (value) =>
    typeof (value as { size?: number })?.size === "number" ? (value as { size: number }).size : (value as { exists?: boolean })?.exists === false ? 0 : 1,
  );
  wrapListen(DocumentReference.prototype as unknown as Record<string, unknown>);
  wrapListen(Query.prototype as unknown as Record<string, unknown>);
  const timer = setInterval(report, REPORT_INTERVAL_MS);
  timer.unref?.();
  log.info("Firestore read audit is on; the top callers are logged every minute.");
}
