#!/usr/bin/env node
/**
 * Generates or rotates the RS256 key that signs "Sign in with Rearvy" ID tokens.
 *
 * The value is printed to stdout for REARVY_OIDC_SIGNING_KEYS. It is never
 * written to disk: it is a private key. Partners cache the public key set, so
 * a rotation has two steps with a wait (at least a day) in between:
 *
 *   node scripts/generate-oidc-signing-key.mjs                   first key
 *   node scripts/generate-oidc-signing-key.mjs --publish-ahead   step 1: publish the next key, keep signing with the old
 *   node scripts/generate-oidc-signing-key.mjs --rotate          step 2: sign with the newest key, keep the old one published
 *
 * The two rotation modes read the current value from REARVY_OIDC_SIGNING_KEYS.
 */
import { calculateJwkThumbprint, exportJWK, generateKeyPair } from "jose";

const PRIVATE_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth", "k"];

function toPublic(jwk) {
  const publicJwk = { ...jwk };
  for (const member of PRIVATE_MEMBERS) delete publicJwk[member];
  return { ...publicJwk, alg: "RS256", use: "sig" };
}

async function newKey() {
  const { privateKey } = await generateKeyPair("RS256", { extractable: true, modulusLength: 2048 });
  const jwk = await exportJWK(privateKey);
  const kid = await calculateJwkThumbprint(toPublic(jwk));
  return { ...jwk, kid, alg: "RS256", use: "sig" };
}

function readCurrent() {
  const raw = process.env.REARVY_OIDC_SIGNING_KEYS?.trim();
  if (!raw) {
    console.error("REARVY_OIDC_SIGNING_KEYS is not set; there is nothing to rotate.");
    process.exit(1);
  }
  const keys = JSON.parse(raw);
  if (!Array.isArray(keys) || keys.length === 0 || !keys[0].d) {
    console.error("REARVY_OIDC_SIGNING_KEYS must be a JSON array whose first key is private.");
    process.exit(1);
  }
  return keys;
}

const mode = process.argv[2];
let output;

if (mode === "--publish-ahead") {
  const [signer, ...rest] = readCurrent();
  const next = await newKey();
  // The signer is untouched; the next key is published as public-only so it
  // is in every partner's cache before the first token is signed with it.
  output = [signer, toPublic(next), ...rest.map(toPublic)];
  console.error(
    `Published ahead: ${next.kid}. The private half of the new key is NOT in this value; save it from the ` +
      "line below before rotating, then run --rotate only after a day.\n" +
      `NEXT_KEY_PRIVATE=${JSON.stringify(next)}`
  );
} else if (mode === "--rotate") {
  const [signer, ...rest] = readCurrent();
  const nextPrivate = process.env.NEXT_KEY_PRIVATE ? JSON.parse(process.env.NEXT_KEY_PRIVATE) : await newKey();
  const others = [signer, ...rest].filter((key) => key.kid !== nextPrivate.kid);
  output = [nextPrivate, ...others.map(toPublic)];
} else if (!mode) {
  output = [await newKey()];
} else {
  console.error(`Unknown option ${mode}. Use --publish-ahead or --rotate, or no option for a first key.`);
  process.exit(1);
}

process.stdout.write(`${JSON.stringify(output)}\n`);
