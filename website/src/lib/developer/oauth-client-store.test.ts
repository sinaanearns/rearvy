import assert from "node:assert/strict";
import test from "node:test";

import {
  formatOAuthSecretPreview,
  generateOAuthClientCredentials,
  hashOAuthSecret,
  parseUriInput,
  toPublicDeveloperOAuthClient,
  validateOAuthClientInput,
  validateOAuthClientPatch,
  verifyOAuthClientSecret,
} from "./oauth-client-store";

test("parseUriInput splits lines/commas and deduplicates", () => {
  assert.deepEqual(
    parseUriInput("https://a.example/cb\nhttps://b.example/cb, https://a.example/cb\n"),
    ["https://a.example/cb", "https://b.example/cb"],
  );
  assert.equal(parseUriInput(123), null);
});

test("validateOAuthClientInput accepts https and localhost callbacks and derives allowed origins", () => {
  const result = validateOAuthClientInput({
    name: "  Glims Web  ",
    redirectUris: "https://glims.example/api/auth/callback\nhttp://localhost:3001/callback",
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.name, "Glims Web");
  assert.deepEqual(result.value.redirect_uris, [
    "https://glims.example/api/auth/callback",
    "http://localhost:3001/callback",
  ]);
  assert.deepEqual(result.value.allowed_origins, [
    "https://glims.example",
    "http://localhost:3001",
  ]);
});

test("validateOAuthClientInput rejects wildcards, fragments, credentials, and non-localhost http", () => {
  for (const badUri of [
    "https://*.example.com/callback",
    "https://app.example.com/callback#frag",
    "https://user:pass@app.example.com/callback",
    "http://app.example.com/callback",
    "javascript:alert(1)",
  ]) {
    const res = validateOAuthClientInput({ name: "App", redirectUris: [badUri] });
    assert.equal(res.ok, false, badUri);
  }

  const badOrigin = validateOAuthClientInput({
    name: "App",
    redirectUris: ["https://app.example.com/callback"],
    allowedOrigins: ["https://app.example.com/extra-path"],
  });
  assert.equal(badOrigin.ok, false);
});

test("validateOAuthClientPatch preserves and merges fields and supports rotation flag", () => {
  const patch = validateOAuthClientPatch(
    {
      name: "MyApp",
      redirect_uris: ["https://app.example.com/cb"],
      allowed_origins: ["https://app.example.com"],
      enabled: true,
    },
    {
      redirectUris: ["https://app.example.com/cb", "http://127.0.0.1:4000/cb"],
      enabled: false,
      rotateSecret: true,
    },
  );
  assert.equal(patch.ok, true);
  if (!patch.ok) return;
  assert.equal(patch.value.enabled, false);
  assert.equal(patch.value.rotateSecret, true);
  assert.deepEqual(patch.value.allowed_origins, [
    "https://app.example.com",
    "http://127.0.0.1:4000",
  ]);
});

test("generated OAuth credentials verify via constant-time hash check and strip secrets on public projection", () => {
  const creds = generateOAuthClientCredentials();
  assert.ok(creds.clientId.startsWith("rvy_cid_"));
  assert.ok(creds.clientSecret.startsWith("rvy_csec_"));
  assert.equal(creds.clientSecretHash, hashOAuthSecret(creds.clientSecret));
  assert.equal(creds.clientSecretPreview, formatOAuthSecretPreview(creds.clientSecret));
  assert.equal(verifyOAuthClientSecret({ client_secret_hash: creds.clientSecretHash }, creds.clientSecret), true);
  assert.equal(verifyOAuthClientSecret({ client_secret_hash: creds.clientSecretHash }, "wrong"), false);

  const pub = toPublicDeveloperOAuthClient({
    id: "app-1",
    owner_user_id: "user-1",
    name: "My App",
    client_id: creds.clientId,
    client_secret_hash: creds.clientSecretHash,
    client_secret_preview: creds.clientSecretPreview,
    subject_salt: creds.subjectSalt,
    redirect_uris: ["https://app.example.com/cb"],
    allowed_origins: ["https://app.example.com"],
    enabled: true,
    created_at: "2026-11-27T00:00:00.000Z",
    updated_at: "2026-11-27T00:00:00.000Z",
  });
  assert.equal("client_secret_hash" in pub, false);
  assert.equal("subject_salt" in pub, false);
  assert.equal(pub.client_id, creds.clientId);
});

