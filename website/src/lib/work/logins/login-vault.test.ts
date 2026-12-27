import assert from "node:assert/strict";
import test from "node:test";

import { generateEncryptionKey } from "@/lib/utils/encryption";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { injectLoginSecrets, maskLoginSecrets, LOGIN_PASSWORD_PLACEHOLDER, LOGIN_USERNAME_PLACEHOLDER } from "@/lib/browser-use/login-placeholders";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { extractLoginCandidates, searchOwnerDataForLogin } from "./login-finder";
import {
  deleteLogin,
  findLoginHandle,
  hostBelongsToSite,
  listLoginHandles,
  LoginVaultError,
  normalizeSite,
  readLoginSecret,
  saveLogin,
} from "./login-vault";

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || generateEncryptionKey();

const PASSWORD = "Sup3r$ecret'\"\\ pass";

test("a website is reduced to its domain, and nothing else is accepted", () => {
  assert.equal(normalizeSite("https://www.LinkedIn.com/in/me?x=1"), "linkedin.com");
  assert.equal(normalizeSite("linkedin.com"), "linkedin.com");
  assert.equal(normalizeSite("app.example.co.uk"), "app.example.co.uk");
  for (const bad of ["", "   ", "not a site", "localhost", "http://", 42, null]) {
    assert.throws(() => normalizeSite(bad), LoginVaultError, `${String(bad)} is refused`);
  }
});

test("a page belongs to a site only if it is the site or a subdomain of it", () => {
  assert.equal(hostBelongsToSite("www.linkedin.com", "linkedin.com"), true);
  assert.equal(hostBelongsToSite("accounts.linkedin.com", "linkedin.com"), true);
  assert.equal(hostBelongsToSite("linkedin.com.evil.io", "linkedin.com"), false);
  assert.equal(hostBelongsToSite("notlinkedin.com", "linkedin.com"), false);
});

test("a saved password is encrypted at rest and never comes back in a handle", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  const handle = await saveLogin(db, "alice", { site: "https://www.linkedin.com", username: "a@x.com", password: PASSWORD });
  assert.equal(handle.site, "linkedin.com");
  assert.equal(handle.source, "owner");
  assert.ok(!JSON.stringify(handle).includes("Sup3r"), "the handle carries no secret");

  const stored = JSON.stringify(fake.all(COLLECTIONS.WORK_LOGINS));
  assert.ok(!stored.includes("Sup3r"), "the password is not stored as text");
  assert.ok(!stored.includes(PASSWORD));

  const secret = await readLoginSecret(db, "alice", "linkedin.com");
  assert.deepEqual(secret, { site: "linkedin.com", username: "a@x.com", password: PASSWORD });
  assert.equal((await findLoginHandle(db, "alice", "linkedin.com"))?.username, "a@x.com");
  assert.ok(!JSON.stringify(await listLoginHandles(db, "alice")).includes("Sup3r"));
});

test("a login is private to its owner and saving again replaces it", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await saveLogin(db, "alice", { site: "linkedin.com", username: "a@x.com", password: "one-pass" });
  assert.equal(await readLoginSecret(db, "bob", "linkedin.com"), null, "another owner cannot read it");
  assert.equal(await findLoginHandle(db, "bob", "linkedin.com"), null);
  assert.deepEqual(await listLoginHandles(db, "bob"), []);

  await saveLogin(db, "alice", { site: "www.linkedin.com", username: "b@x.com", password: "two-pass" });
  assert.equal((await listLoginHandles(db, "alice")).length, 1, "one login per site");
  assert.equal((await readLoginSecret(db, "alice", "linkedin.com"))?.password, "two-pass");

  const [mine] = await listLoginHandles(db, "alice");
  await assert.rejects(() => deleteLogin(db, "bob", mine.id), /not found/i, "another owner cannot delete it");
  await deleteLogin(db, "alice", mine.id);
  assert.equal(await readLoginSecret(db, "alice", "linkedin.com"), null);
});

test("an incomplete login is refused", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await assert.rejects(() => saveLogin(db, "alice", { site: "linkedin.com", username: "", password: "x" }), LoginVaultError);
  await assert.rejects(() => saveLogin(db, "alice", { site: "linkedin.com", username: "a@x.com", password: "" }), LoginVaultError);
  await assert.rejects(() => saveLogin(db, "alice", { site: "nope", username: "a@x.com", password: "x" }), LoginVaultError);
});

test("the sign-in placeholders are filled only on the login's own site", () => {
  const login = { site: "linkedin.com", username: "a@x.com", password: PASSWORD };
  const code = `await page.fill('#u', '${LOGIN_USERNAME_PLACEHOLDER}')\nawait page.fill('#p', '${LOGIN_PASSWORD_PLACEHOLDER}')`;

  const ok = injectLoginSecrets(code, login, "https://www.linkedin.com/login");
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.ok(ok.code.includes("a@x.com"));
    assert.ok(!ok.code.includes("{{REARVY"), "no placeholder is left behind");
    assert.ok(ok.code.includes("\\'") && ok.code.includes("\\\\"), "quotes and backslashes are escaped for the page script");
  }

  for (const elsewhere of ["https://evil.example/login", "https://linkedin.com.evil.io/", "about:blank", null, undefined]) {
    const refused = injectLoginSecrets(code, login, elsewhere);
    assert.equal(refused.ok, false, `refused on ${String(elsewhere)}`);
  }
  assert.equal(injectLoginSecrets(code, null, "https://linkedin.com/").ok, false, "no login, no fill");
  assert.deepEqual(injectLoginSecrets("await page.goto('https://x.com')", null, null), { ok: true, code: "await page.goto('https://x.com')" });
});

test("anything a step prints is scrubbed of the saved login", () => {
  const login = { site: "linkedin.com", username: "a@x.com", password: "hunter22" };
  const masked = maskLoginSecrets("typed a@x.com / hunter22 then failed: hunter22", login);
  assert.ok(!masked.includes("hunter22") && !masked.includes("a@x.com"));
  assert.equal(maskLoginSecrets("nothing here", null), "nothing here");
});

test("a login written near the site's name is found, and a blanked one is not", () => {
  const found = extractLoginCandidates(
    "My LinkedIn login is me@work.com and the password is 'Tr0ub4dor&3'. Use it for outreach.",
    "linkedin.com",
    "message"
  );
  assert.deepEqual(found.map((c) => [c.username, c.password]), [["me@work.com", "Tr0ub4dor&3"]]);
  assert.deepEqual(extractLoginCandidates("linkedin password: [REDACTED_SECRET] user: me@work.com", "linkedin.com", "memory"), []);
  assert.deepEqual(extractLoginCandidates("my github password: abc12345 user: me@work.com", "linkedin.com", "message"), [], "a different site is not mistaken for this one");
  assert.deepEqual(extractLoginCandidates("linkedin is great", "linkedin.com", "message"), []);
});

test("the search reads only the owner's own messages and memories", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await fake.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc("m1").set({
    user_id: "bob", role: "user", text: "linkedin user: bob@x.com password: bobs-secret", created_at: "2026-10-01T00:00:00.000Z",
  });
  await fake.collection(COLLECTIONS.WORK_AGENT_MESSAGES).doc("m2").set({
    user_id: "alice", role: "user", text: "linkedin user: alice@x.com password: alices-secret", created_at: "2026-10-01T00:00:00.000Z",
  });
  const candidate = await searchOwnerDataForLogin(db, "alice", "linkedin.com");
  assert.equal(candidate?.username, "alice@x.com");
  assert.equal(candidate?.password, "alices-secret");
  assert.equal(await searchOwnerDataForLogin(db, "carol", "linkedin.com"), null);
});
