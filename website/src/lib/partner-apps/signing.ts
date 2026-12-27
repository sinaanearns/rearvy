import { createHash } from "crypto";
import {
  SignJWT,
  calculateJwkThumbprint,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  type JWK,
  type JWTPayload,
} from "jose";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("OidcSigning");

export const ID_TOKEN_ALGORITHM = "RS256";

/** An ID token is proof of a sign-in that just happened, so it is short-lived. */
export const ID_TOKEN_TTL_SECONDS = 10 * 60;

type SigningPrivateKey = Awaited<ReturnType<typeof importJWK>>;

export interface SigningKeySet {
  /** `kid` of the key that signs new tokens. */
  currentKid: string;
  currentKey: SigningPrivateKey;
  /** Every public key partners may still need: the current one and any retired ones. */
  publicJwks: JWK[];
}

export class OidcNotConfiguredError extends Error {
  constructor(message = "Rearvy's OpenID Connect signing keys are not configured.") {
    super(message);
    this.name = "OidcNotConfiguredError";
  }
}

const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"] as const;

/** Strips every private member, leaving only what a partner may see. */
export function toPublicJwk(jwk: JWK): JWK {
  const publicJwk: Record<string, unknown> = { ...jwk };
  for (const member of PRIVATE_MEMBERS) delete publicJwk[member];
  return { ...(publicJwk as JWK), alg: ID_TOKEN_ALGORITHM, use: "sig" };
}

/** Generates a fresh signing key as a private JWK whose `kid` is its RFC 7638 thumbprint. */
export async function generateSigningJwk(): Promise<JWK> {
  const { privateKey } = await generateKeyPair(ID_TOKEN_ALGORITHM, { extractable: true });
  const jwk = await exportJWK(privateKey);
  const kid = await calculateJwkThumbprint(toPublicJwk(jwk));
  return { ...jwk, kid, alg: ID_TOKEN_ALGORITHM, use: "sig" };
}

/**
 * Builds a key set from the JSON array in `REARVY_OIDC_SIGNING_KEYS`.
 *
 * The first entry signs and so must be a full private JWK. Later entries are
 * retired keys kept only so tokens signed just before a rotation still verify;
 * they may carry private members but only their public halves are published.
 */
export async function parseSigningKeys(raw: string): Promise<SigningKeySet> {
  let entries: unknown;
  try {
    entries = JSON.parse(raw);
  } catch {
    throw new OidcNotConfiguredError("REARVY_OIDC_SIGNING_KEYS is not valid JSON.");
  }
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new OidcNotConfiguredError("REARVY_OIDC_SIGNING_KEYS must be a non-empty JSON array of JWKs.");
  }

  const jwks = entries as JWK[];
  const seen = new Set<string>();
  for (const jwk of jwks) {
    if (!jwk || jwk.kty !== "RSA" || typeof jwk.kid !== "string" || !jwk.kid) {
      throw new OidcNotConfiguredError("Every OpenID Connect signing key must be an RSA JWK with a kid.");
    }
    if (seen.has(jwk.kid)) {
      throw new OidcNotConfiguredError(`OpenID Connect signing key "${jwk.kid}" is listed twice.`);
    }
    seen.add(jwk.kid);
  }

  const [current] = jwks;
  if (!current.d) {
    throw new OidcNotConfiguredError("The first OpenID Connect signing key must include its private part.");
  }

  const currentKey = await importJWK({ ...current, alg: ID_TOKEN_ALGORITHM }, ID_TOKEN_ALGORITHM);
  return {
    currentKid: current.kid as string,
    currentKey,
    publicJwks: jwks.map(toPublicJwk),
  };
}

let cached: { raw: string; keys: Promise<SigningKeySet> } | null = null;
let ephemeral: Promise<SigningKeySet> | null = null;

/**
 * Loads the configured keys. Production fails closed: with no key there is no
 * way to issue an ID token, and inventing one would invalidate every token on
 * the next restart. A development server may mint a throwaway key instead.
 */
export function loadSigningKeys(env: Record<string, string | undefined> = process.env): Promise<SigningKeySet> {
  const raw = env.REARVY_OIDC_SIGNING_KEYS?.trim();

  if (raw) {
    if (!cached || cached.raw !== raw) {
      const entry = { raw, keys: parseSigningKeys(raw) };
      cached = entry;
      // A bad value must not be cached as a permanent failure.
      entry.keys.catch(() => {
        if (cached === entry) cached = null;
      });
    }
    return cached.keys;
  }

  if (env.NODE_ENV === "production") {
    return Promise.reject(new OidcNotConfiguredError());
  }

  if (!ephemeral) {
    log.warn("REARVY_OIDC_SIGNING_KEYS is not set; using a throwaway key. ID tokens will not survive a restart.");
    ephemeral = generateSigningJwk().then((jwk) => parseSigningKeys(JSON.stringify([jwk])));
  }
  return ephemeral;
}

/** The body served at `/.well-known/jwks.json`. */
export function publicJwkSet(keys: SigningKeySet): { keys: JWK[] } {
  return { keys: keys.publicJwks };
}

/** Left half of the access token's SHA-256, base64url: the `at_hash` claim (OIDC Core §3.1.3.6). */
export function accessTokenHash(accessToken: string): string {
  const digest = createHash("sha256").update(accessToken, "ascii").digest();
  return digest.subarray(0, digest.length / 2).toString("base64url");
}

export interface IdTokenInput {
  issuer: string;
  audience: string;
  claims: { sub: string } & Record<string, unknown>;
  authTime: number;
  nonce?: string | null;
  accessToken?: string;
  /** Seconds since the epoch; injectable for tests. */
  now?: number;
}

export async function signIdToken(keys: SigningKeySet, input: IdTokenInput): Promise<string> {
  const issuedAt = input.now ?? Math.floor(Date.now() / 1000);
  const payload: JWTPayload = {
    ...input.claims,
    auth_time: input.authTime,
    ...(input.nonce ? { nonce: input.nonce } : {}),
    ...(input.accessToken ? { at_hash: accessTokenHash(input.accessToken) } : {}),
  };

  return new SignJWT(payload)
    .setProtectedHeader({ alg: ID_TOKEN_ALGORITHM, kid: keys.currentKid, typ: "JWT" })
    .setIssuer(input.issuer)
    .setAudience(input.audience)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + ID_TOKEN_TTL_SECONDS)
    .sign(keys.currentKey);
}

/**
 * Verifies an ID token the way a partner's OIDC library does: against the
 * published JWKS, pinning algorithm, issuer, and audience. Used by tests and
 * any future `id_token_hint` handling.
 */
export async function verifyIdToken(
  token: string,
  jwks: { keys: JWK[] },
  expected: { issuer: string; audience: string; now?: number }
) {
  const { payload, protectedHeader } = await jwtVerify(token, createLocalJWKSet(jwks), {
    algorithms: [ID_TOKEN_ALGORITHM],
    issuer: expected.issuer,
    audience: expected.audience,
    ...(expected.now !== undefined ? { currentDate: new Date(expected.now * 1000) } : {}),
  });
  return { payload, header: protectedHeader };
}
