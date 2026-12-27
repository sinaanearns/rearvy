import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DecodedIdToken } from "firebase-admin/auth";
import type { DocumentSnapshot, Transaction } from "firebase-admin/firestore";
import { z } from "zod";

import { adminAuth, adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { serviceUserRef } from "@/lib/rearvy-connectors/services/service-runtime-state";
import { authorizationRequest, browserSessionId, opaqueSecret } from "./contracts";
import type { PartnerApp } from "./registry";

const TICKET_TTL = 60_000;
const LAUNCH_TTL = 8 * 60 * 60_000;

export class PartnerError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export const newSecret = () => randomBytes(32).toString("base64url");
export const hashSecret = (value: string) => createHash("sha256").update(value).digest("hex");
const ref = (collection: string, ...keys: string[]) =>
  adminDb.collection(collection).doc(hashSecret(JSON.stringify(keys)));
const grants = (app: OidcClientApp, uid: string) => ref(COLLECTIONS.PARTNER_APP_GRANTS, app.id, uid);
const sessions = (uid: string, sessionId: string) => ref(COLLECTIONS.PARTNER_APP_BROWSER_SESSIONS, uid, sessionId);
const launches = (launchId: string) => ref(COLLECTIONS.PARTNER_APP_LAUNCHES, launchId);
const tickets = (ticket: string) => ref(COLLECTIONS.PARTNER_APP_TICKETS, ticket);

function deadlines(ttl: number) {
  const expires = Date.now() + ttl;
  return { expires, expireAt: new Date(expires) };
}

const grantSchema = z.object({ epoch: opaqueSecret });
const principal = z.object({ uid: z.string(), authTime: z.number().int() });
const launchSchema = principal.extend({
  appId: z.string(), sessionId: browserSessionId, epoch: opaqueSecret, expires: z.number(),
  redeemedAt: z.number().optional(),
});
const oidcTicket = principal.extend({
  kind: z.literal("oidc"), appId: z.string(), epoch: opaqueSecret, request: authorizationRequest,
});
const launchTicket = z.object({ kind: z.enum(["desktop", "web", "embed"]), launchId: opaqueSecret });

function usable(snapshot: DocumentSnapshot) {
  return Number(snapshot.get("expires")) > Date.now() && !snapshot.get("revoked");
}

function sameDigest(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function validClientSecret(app: PartnerApp, secret: string) {
  return sameDigest(hashSecret(secret), app.secretHash);
}

export async function authenticatedUser(request: Request) {
  const token = request.headers.get("authorization");
  if (!token?.startsWith("Bearer ") || token.length > 8192) throw new PartnerError(401, "sign_in_required");
  try {
    return await adminAuth.verifyIdToken(token.slice(7), true);
  } catch {
    throw new PartnerError(401, "sign_in_required");
  }
}

export type OidcClientApp = Pick<PartnerApp, "id" | "name" | "clientId" | "subjectSalt">;

async function currentIdentity(app: OidcClientApp, { uid, authTime }: z.infer<typeof principal>) {
  const user = await adminAuth.getUser(uid).catch(() => null);
  if (!user?.email || !user.emailVerified || user.disabled ||
      Date.parse(user.tokensValidAfterTime ?? "") > authTime * 1000) {
    throw new PartnerError(403, "verified_email_required");
  }
  return { sub: serviceUserRef(app.subjectSalt, uid), email: user.email, email_verified: true as const };
}

export async function hasGrant(app: PartnerApp, uid: string) {
  return grantSchema.safeParse((await grants(app, uid).get()).data()).success;
}

export async function disconnectPartner(app: PartnerApp, uid: string) {
  await grants(app, uid).delete();
}

export async function revokeBrowserSession(uid: string, sessionId: string) {
  await sessions(uid, sessionId).set({ uid, revoked: true, ...deadlines(LAUNCH_TTL) });
}

function allow(tx: Transaction, snap: DocumentSnapshot, uid: string, consent: boolean) {
  const grant = grantSchema.safeParse(snap.data());
  if (grant.success) return grant.data.epoch;
  if (!consent) throw new PartnerError(409, "consent_required");
  const epoch = newSecret();
  tx.set(snap.ref, { epoch, uid, grantedAt: new Date() });
  return epoch;
}

export async function issueLaunch(
  app: PartnerApp, user: DecodedIdToken, sessionId: string, consent: boolean, desktop: boolean,
) {
  const identity = { uid: user.uid, authTime: user.auth_time };
  await currentIdentity(app, identity);
  const launchId = newSecret();
  const ticket = newSecret();
  const closeSecret = newSecret();
  await adminDb.runTransaction(async (tx) => {
    const [grant, session] = await tx.getAll(grants(app, user.uid), sessions(user.uid, sessionId));
    if (session.get("revoked")) throw new PartnerError(401, "sign_in_required");
    const epoch = allow(tx, grant, user.uid, consent);
    tx.set(session.ref, { uid: user.uid, ...deadlines(LAUNCH_TTL) });
    tx.create(launches(launchId), {
      ...identity, sessionId, epoch, appId: app.id, closeHash: hashSecret(closeSecret), ...deadlines(LAUNCH_TTL),
    });
    tx.create(tickets(ticket), { kind: desktop ? "desktop" : "web", uid: user.uid, launchId, ...deadlines(TICKET_TTL) });
  });
  return { launchId, ticket, closeSecret };
}

async function readActiveLaunch(tx: Transaction, app: PartnerApp, launchId: string) {
  const snapshot = await tx.get(launches(launchId));
  const launch = launchSchema.safeParse(snapshot.data());
  if (!launch.success || launch.data.appId !== app.id || !usable(snapshot)) {
    throw new PartnerError(403, "launch_ended");
  }
  const { uid, sessionId, epoch } = launch.data;
  const [grant, session] = await tx.getAll(grants(app, uid), sessions(uid, sessionId));
  if (grant.get("epoch") !== epoch || !usable(session)) throw new PartnerError(403, "launch_ended");
  return launch.data;
}

export async function activeLaunch(app: PartnerApp, launchId: string) {
  const launch = await adminDb.runTransaction(
    (tx) => readActiveLaunch(tx, app, launchId), { readOnly: true },
  );
  if (!launch.redeemedAt) throw new PartnerError(403, "launch_ended");
  await currentIdentity(app, launch);
}

export async function closeLaunch(launchId: string, secret: string) {
  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(launches(launchId));
    const stored = snap.get("closeHash");
    if (!usable(snap) || typeof stored !== "string" || !sameDigest(stored, hashSecret(secret))) return false;
    tx.update(snap.ref, { revoked: true });
    return true;
  });
}

export async function exchangeLaunch(app: PartnerApp, ticket: string, kind: "desktop" | "web" | "embed") {
  const replacement = newSecret();
  const { launch, launchId } = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(tickets(ticket));
    const parsed = launchTicket.safeParse(snap.data());
    if (!parsed.success || parsed.data.kind !== kind || !usable(snap)) throw new PartnerError(400, "invalid_grant");
    const { launchId } = parsed.data;
    const launch = await readActiveLaunch(tx, app, launchId);
    tx.delete(snap.ref);
    if (kind !== "embed") {
      tx.create(tickets(replacement), { kind: "embed", uid: launch.uid, launchId, ...deadlines(TICKET_TTL) });
    } else {
      tx.update(launches(launchId), { redeemedAt: Date.now() });
    }
    return { launch, launchId };
  });
  const identity = await currentIdentity(app, launch);
  return { launchId, identity, ticket: replacement, expires: launch.expires };
}

export async function issueAuthorization(
  app: OidcClientApp, user: DecodedIdToken, request: z.infer<typeof authorizationRequest>,
) {
  const identity = { uid: user.uid, authTime: user.auth_time };
  await currentIdentity(app, identity);
  const code = newSecret();
  await adminDb.runTransaction(async (tx) => {
    const epoch = allow(tx, await tx.get(grants(app, user.uid)), user.uid, true);
    tx.create(tickets(code), { kind: "oidc", appId: app.id, epoch, ...identity, request, ...deadlines(TICKET_TTL) });
  });
  return code;
}

export async function exchangeAuthorization(app: OidcClientApp, code: string, redirectUri: string, challenge: string) {
  const data = await adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(tickets(code));
    const parsed = oidcTicket.safeParse(snap.data());
    if (!parsed.success || !usable(snap) || parsed.data.appId !== app.id ||
        parsed.data.request.redirect_uri !== redirectUri || !sameDigest(parsed.data.request.code_challenge, challenge)) {
      throw new PartnerError(400, "invalid_grant");
    }
    const grant = await tx.get(grants(app, parsed.data.uid));
    if (grant.get("epoch") !== parsed.data.epoch) throw new PartnerError(400, "invalid_grant");
    tx.delete(snap.ref);
    return parsed.data;
  });
  return { claims: await currentIdentity(app, data), authTime: data.authTime, nonce: data.request.nonce };
}
