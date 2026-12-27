import assert from "node:assert/strict";
import test from "node:test";

import { generateEncryptionKey } from "@/lib/utils/encryption";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  injectLoginSecrets,
  loginPlaceholderGuidance,
  LOGIN_TOTP_PLACEHOLDER,
  maskLoginSecrets,
} from "@/lib/browser-use/login-placeholders";
import { InMemoryFirestore } from "../agent/in-memory-firestore";
import { generateTotp, parseTotpInput, recentTotpCodes, secondsUntilNextCode, TotpError } from "./login-totp";
import { findLoginHandle, listLoginHandles, readLoginSecret, saveLogin } from "./login-vault";

process.env.INTEGRATION_ENCRYPTION_KEY = process.env.INTEGRATION_ENCRYPTION_KEY || generateEncryptionKey();

// RFC 6238 appendix B seeds, base32 of the ASCII keys, with the published 8-digit codes.
const SEED_SHA1 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
const SEED_SHA256 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA";
const SEED_SHA512 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA";

test("codes match the RFC 6238 test vectors for every algorithm", () => {
  const vectors: Array<[string, string, number, string]> = [
    [SEED_SHA1, "SHA1", 59, "94287082"],
    [SEED_SHA1, "SHA1", 1111111109, "07081804"],
    [SEED_SHA1, "SHA1", 1234567890, "89005924"],
    [SEED_SHA256, "SHA256", 59, "46119246"],
    [SEED_SHA256, "SHA256", 1111111109, "68084774"],
    [SEED_SHA512, "SHA512", 59, "90693936"],
    [SEED_SHA512, "SHA512", 1111111109, "25091201"],
  ];
  for (const [secret, algorithm, seconds, expected] of vectors) {
    const config = parseTotpInput(`otpauth://totp/test?secret=${secret}&digits=8&period=30&algorithm=${algorithm}`);
    assert.equal(generateTotp(config, seconds * 1000), expected, `${algorithm} at ${seconds}`);
  }
});

test("a bare secret defaults to six digits every thirty seconds, and spaces and case do not matter", () => {
  const config = parseTotpInput("gezd gnbv gy3t qojq gezd gnbv gy3t qojq");
  assert.deepEqual(config, { secret: SEED_SHA1, digits: 6, period: 30, algorithm: "SHA1" });
  assert.equal(generateTotp(config, 59_000), "287082");
});

test("an otpauth link carries its own digits, period and algorithm", () => {
  const config = parseTotpInput(`otpauth://totp/Acme:me@x.com?secret=${SEED_SHA1}&issuer=Acme&digits=7&period=60&algorithm=sha1`);
  assert.equal(config.digits, 7);
  assert.equal(config.period, 60);
  assert.equal(generateTotp(config, 59_000).length, 7);
});

test("anything that is not a usable authenticator secret is refused", () => {
  const bad: unknown[] = [
    "",
    "   ",
    42,
    null,
    "not base32 !!!",
    "AAAA", // far too short to be real
    "otpauth://hotp/x?secret=" + SEED_SHA1, // counter based, not time based
    `otpauth://totp/x?secret=${SEED_SHA1}&digits=9`,
    `otpauth://totp/x?secret=${SEED_SHA1}&period=1`,
    `otpauth://totp/x?secret=${SEED_SHA1}&algorithm=MD5`,
    "otpauth://totp/x",
    "A".repeat(3_000),
  ];
  for (const input of bad) {
    assert.throws(() => parseTotpInput(input), TotpError, `${String(input).slice(0, 30)} is refused`);
  }
});

test("the countdown and the scrub window are consistent with the clock", () => {
  const config = parseTotpInput(SEED_SHA1);
  assert.equal(Math.round(secondsUntilNextCode(config, 59_000)), 1);
  assert.equal(Math.round(secondsUntilNextCode(config, 60_000)), 30);
  const codes = recentTotpCodes(config, 59_000);
  assert.equal(codes.length, 3);
  assert.equal(codes[1], generateTotp(config, 59_000));
});

async function saved() {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await saveLogin(db, "alice", { site: "github.com", username: "a@x.com", password: "pw-one-pw", totpSecret: SEED_SHA1 });
  return { fake, db };
}

test("the authenticator secret is sealed at rest and only a flag is ever shown", async () => {
  const { fake, db } = await saved();
  const stored = JSON.stringify(fake.all(COLLECTIONS.WORK_LOGINS));
  assert.ok(!stored.includes(SEED_SHA1), "the secret is not stored as text");
  const handle = await findLoginHandle(db, "alice", "github.com");
  assert.equal(handle?.has_totp, true);
  assert.ok(!JSON.stringify(await listLoginHandles(db, "alice")).includes(SEED_SHA1));
  const secret = await readLoginSecret(db, "alice", "github.com");
  assert.equal(secret?.totp?.secret, SEED_SHA1);
  assert.equal(await readLoginSecret(db, "bob", "github.com"), null, "another owner cannot read it");
});

test("changing the password keeps the authenticator, and null removes it", async () => {
  const { db } = await saved();
  await saveLogin(db, "alice", { site: "github.com", username: "a@x.com", password: "pw-two-pw" });
  assert.equal((await readLoginSecret(db, "alice", "github.com"))?.totp?.secret, SEED_SHA1);
  await saveLogin(db, "alice", { site: "github.com", username: "a@x.com", password: "pw-two-pw", totpSecret: null });
  assert.equal((await readLoginSecret(db, "alice", "github.com"))?.totp, undefined);
  assert.equal((await findLoginHandle(db, "alice", "github.com"))?.has_totp, false);
  await assert.rejects(
    () => saveLogin(db, "alice", { site: "github.com", username: "a@x.com", password: "pw-two-pw", totpSecret: "nope!" }),
    /base32|short|required/i
  );
});

test("a different account on the same site does not inherit the old authenticator", async () => {
  const { db } = await saved();
  await saveLogin(db, "alice", { site: "github.com", username: "new@x.com", password: "pw-new-pw1" });
  assert.equal((await readLoginSecret(db, "alice", "github.com"))?.totp, undefined);
});

test("the code is computed when typed, only on the login's own site, and scrubbed afterwards", async () => {
  const { db } = await saved();
  const login = (await readLoginSecret(db, "alice", "github.com"))!;
  const now = 1_700_000_005_000; // 25 s left in the window
  const code = generateTotp(login.totp!, now);
  const source = `page.fill('#otp', '${LOGIN_TOTP_PLACEHOLDER}')`;

  const ok = injectLoginSecrets(source, login, "https://github.com/sessions/two-factor", now);
  assert.ok(ok.ok && ok.code === `page.fill('#otp', '${code}')`);

  const lookalike = injectLoginSecrets(source, login, "https://github.com.evil.io/two-factor", now);
  assert.equal(lookalike.ok, false, "never typed on another site");
  assert.ok(!JSON.stringify(lookalike).includes(code));

  const edge = injectLoginSecrets(source, login, "https://github.com/", 1_700_000_039_000 - 1_000); // 1 s before the edge
  assert.ok(edge.ok && edge.code.includes(generateTotp(login.totp!, 1_700_000_039_000 - 1_000, 1)), "a code about to expire is skipped for the next one");

  assert.equal(
    maskLoginSecrets(`typed ${code} then ${generateTotp(login.totp!, now, -1)}`, login, now),
    "typed [authenticator code] then [authenticator code]"
  );
});

test("a login without an authenticator cannot fill the code placeholder, and the model is told accordingly", async () => {
  const db = new InMemoryFirestore().asFirestore();
  await saveLogin(db, "alice", { site: "github.com", username: "a@x.com", password: "pw-one-pw" });
  const login = (await readLoginSecret(db, "alice", "github.com"))!;
  const refused = injectLoginSecrets(`page.fill('#otp','${LOGIN_TOTP_PLACEHOLDER}')`, login, "https://github.com/");
  assert.equal(refused.ok, false);
  assert.ok(!loginPlaceholderGuidance(login)!.includes(LOGIN_TOTP_PLACEHOLDER), "no placeholder offered when there is no secret");

  const { db: withTotp } = await saved();
  const guidance = loginPlaceholderGuidance((await readLoginSecret(withTotp, "alice", "github.com"))!)!;
  assert.ok(guidance.includes(LOGIN_TOTP_PLACEHOLDER));
  assert.ok(!guidance.includes(SEED_SHA1), "guidance never carries the secret");
  assert.equal(loginPlaceholderGuidance(null), null);
});
