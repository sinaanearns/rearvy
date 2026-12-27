import assert from "node:assert/strict";
import test from "node:test";

import {
  SHOPIFY_INSTALL_CLAIM_TTL_MS,
  createShopifyInstallClaim,
  hashShopifyInstallClaimToken,
  isValidShopifyInstallClaim,
} from "./install-claim";

test("only the installing browser's claim token links a pending store", () => {
  const now = Date.UTC(2026, 8, 22, 12, 0, 0);
  const claim = createShopifyInstallClaim(now);

  assert.notEqual(claim.token, claim.tokenHash);
  assert.equal(claim.tokenHash, hashShopifyInstallClaimToken(claim.token));
  assert.equal(claim.expiresAt.getTime(), now + SHOPIFY_INSTALL_CLAIM_TTL_MS);

  const stored = { storedHash: claim.tokenHash, expiresAt: claim.expiresAt };
  assert.equal(isValidShopifyInstallClaim({ ...stored, token: claim.token, now }), true);

  // Another signed-in user who only knows the shop domain has no token.
  assert.equal(isValidShopifyInstallClaim({ ...stored, token: undefined, now }), false);
  assert.equal(isValidShopifyInstallClaim({ ...stored, token: "", now }), false);
  assert.equal(
    isValidShopifyInstallClaim({ ...stored, token: createShopifyInstallClaim(now).token, now }),
    false
  );
});

test("an abandoned install cannot be claimed after it expires", () => {
  const now = Date.UTC(2026, 8, 22, 12, 0, 0);
  const claim = createShopifyInstallClaim(now);

  assert.equal(
    isValidShopifyInstallClaim({
      token: claim.token,
      storedHash: claim.tokenHash,
      expiresAt: claim.expiresAt,
      now: now + SHOPIFY_INSTALL_CLAIM_TTL_MS + 1,
    }),
    false
  );
});

test("accepts a Firestore timestamp and rejects records without a claim", () => {
  const now = Date.UTC(2026, 8, 22, 12, 0, 0);
  const claim = createShopifyInstallClaim(now);
  const firestoreTimestamp = { toMillis: () => claim.expiresAt.getTime() };

  assert.equal(
    isValidShopifyInstallClaim({
      token: claim.token,
      storedHash: claim.tokenHash,
      expiresAt: firestoreTimestamp,
      now,
    }),
    true
  );

  // Pending records written before claim tokens existed have neither field.
  assert.equal(
    isValidShopifyInstallClaim({ token: claim.token, storedHash: undefined, expiresAt: undefined, now }),
    false
  );
  assert.equal(
    isValidShopifyInstallClaim({ token: claim.token, storedHash: "not-hex", expiresAt: claim.expiresAt, now }),
    false
  );
});
