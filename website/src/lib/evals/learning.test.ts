import assert from "node:assert/strict";
import test from "node:test";

import { LearningError, getLearningConsent, setLearningConsent } from "@/lib/learning/consent";
import { addLearningExample, deleteLearningExample, listLearningExamples } from "@/lib/learning/examples";
import { buildRearvyDataset, exportCompanyDataset, learningStatus, toJsonl, TRAINING_SYSTEM_PROMPT } from "@/lib/learning/export";
import { subjectHash } from "@/lib/data-lifecycle/receipts";
import { EvalWorld } from "./world";

/**
 * LEARNING GATE. What may be learned from, and that withdrawing something really stops it being learned from.
 * The training folder only ever reads what these functions export, so these rules hold for every adapter.
 */

const owner = (w: EvalWorld) => w.acmeBoss.tenant;
const sam = (w: EvalWorld) => w.acmeSam.tenant;

async function consenting() {
  const w = new EvalWorld();
  await setLearningConsent(w.db, owner(w), true);
  return w;
}

test("learning is off until the owner switches it on, and only the owner can", async () => {
  const w = new EvalWorld();
  assert.equal((await getLearningConsent(w.db, "acme")).enabled, false);
  await assert.rejects(() => addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "q", response: "a" }), (e: unknown) => e instanceof LearningError && e.code === "consent_off");
  await assert.rejects(() => exportCompanyDataset(w.db, "acme"), /switched off/);
  await assert.rejects(() => setLearningConsent(w.db, sam(w), true), (e: unknown) => e instanceof LearningError && e.status === 403);
  await assert.rejects(() => setLearningConsent(w.db, w.acmeClient.tenant, true), LearningError);
  assert.equal((await setLearningConsent(w.db, owner(w), true)).consent.enabled, true);
});

test("approved examples: who may add which, and secrets are refused", async () => {
  const w = await consenting();
  const ok = await addLearningExample(w.db, sam(w), { kind: "accepted_answer", prompt: "How do we greet a client?", response: "Warmly, by name, and we confirm what they need first." });
  assert.equal(ok.visibility, "staff");
  await assert.rejects(() => addLearningExample(w.db, sam(w), { kind: "accepted_answer", prompt: "q", response: "a", visibility: "owner" }), /owner/);
  await assert.rejects(() => addLearningExample(w.db, w.acmeClient.tenant, { kind: "accepted_answer", prompt: "q", response: "a" }), LearningError);
  await assert.rejects(() => addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "What is the wifi?", response: "The password is hunter2 and the key is sk-live-abcdefghijklmnopqrstuvwx" }), (e: unknown) => e instanceof LearningError && e.code === "secret");
  await assert.rejects(() => addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "", response: "a" }), /both/);
  await assert.rejects(() => addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "q", response: "a", sourceRefs: ["../etc/passwd"] }), /Sources look like/);
  // The owner sees all; an employee sees only their own.
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "How do we sign off?", response: "Kind regards, and the team name." });
  assert.equal((await listLearningExamples(w.db, owner(w))).length, 2);
  assert.equal((await listLearningExamples(w.db, sam(w))).length, 1);
  assert.equal((await listLearningExamples(w.db, w.acmeLee.tenant)).length, 0);
});

test("export holds only current, approved, consented examples of one company at the audience's level", async () => {
  const w = await consenting();
  await setLearningConsent(w.db, w.globexBoss.tenant, true);
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "STAFF-Q greeting", response: "STAFF-A warm greeting" });
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "PUBLIC-Q hours", response: "PUBLIC-A open nine to five", visibility: "public" });
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "OWNER-Q margins", response: "OWNER-A private margin talk", visibility: "owner" });
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "STAFF-Q greeting", response: "STAFF-A warm greeting" }); // exact duplicate
  await addLearningExample(w.db, w.globexBoss.tenant, { kind: "owner_written", prompt: "GLOBEX-Q", response: "GLOBEX-A" });

  const staff = await exportCompanyDataset(w.db, "acme", { audience: "staff" });
  const text = toJsonl(staff.rows);
  assert.ok(text.includes("STAFF-A") && text.includes("PUBLIC-A"));
  assert.equal(text.includes("OWNER-A"), false, "an adapter for staff never learns owner-only material");
  assert.equal(text.includes("GLOBEX"), false, "never another company's examples");
  assert.equal(staff.rows.length, 2, "the duplicate is dropped");
  assert.ok(staff.rows.every((row) => row.messages[0].content === TRAINING_SYSTEM_PROMPT && row.messages.length === 3));

  assert.equal((await exportCompanyDataset(w.db, "acme", { audience: "public" })).rows.length, 1);
  assert.equal((await exportCompanyDataset(w.db, "acme", { audience: "owner" })).rows.length, 3);

  const { manifest } = staff;
  assert.equal(manifest.kind, "company");
  assert.equal(manifest.rows, 2);
  assert.equal(manifest.example_hashes.length, 2);
  const manifestText = JSON.stringify(manifest);
  assert.equal(manifestText.includes("acme"), false, "the manifest never names the company");
  assert.equal(manifestText.includes("STAFF-A"), false, "nor holds any content");
});

test("deleting or changing a source taints what was learned from it; it is never exported again", async () => {
  const w = await consenting();
  const docId = await w.addDocument(w.acmeBoss, "Refund policy", "Refunds are accepted for 14 days.", "staff");
  await w.setFacts(w.acmeBoss, [{ key: "company_name", value: "GYT" }]);
  const fromDoc = await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "DOC-Q refund", response: "DOC-A refund answer", sourceRefs: [`doc:${docId}`] });
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "FACT-Q name", response: "FACT-A name answer", sourceRefs: ["fact:company_name"] });
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "FREE-Q greeting", response: "FREE-A greeting answer" });

  const before = await exportCompanyDataset(w.db, "acme");
  assert.equal(before.rows.length, 3);

  // Delete the document: its example is tainted, the others are untouched.
  const { receipt } = await w.deleteDocument(w.acmeBoss, docId);
  assert.equal(receipt.counts.examples_tainted, 1);
  const afterDoc = toJsonl((await exportCompanyDataset(w.db, "acme")).rows);
  assert.equal(afterDoc.includes("DOC-A"), false);
  assert.ok(afterDoc.includes("FACT-A") && afterDoc.includes("FREE-A"));

  // Correct the fact: its example is tainted too.
  await w.setFacts(w.acmeBoss, [{ key: "company_name", value: "UYI" }]);
  const afterFact = toJsonl((await exportCompanyDataset(w.db, "acme")).rows);
  assert.equal(afterFact.includes("FACT-A"), false);
  assert.ok(afterFact.includes("FREE-A"));

  // The status check, from the OLD manifest, names exactly the revoked examples, so an adapter trained on them is switched off.
  const status = await learningStatus(w.db, "acme", before.manifest);
  assert.equal(status.consent_enabled, true);
  assert.equal(status.revoked_hashes.length, 2);
  assert.ok(status.revoked_hashes.includes(subjectHash("acme", fromDoc.id)));
  assert.equal((await learningStatus(w.db, "acme", (await exportCompanyDataset(w.db, "acme")).manifest)).revoked_hashes.length, 0);
});

test("switching learning off deletes every example, leaves a receipt, and revokes everything exported", async () => {
  const w = await consenting();
  await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "Q1 greeting", response: "A1 warm" });
  await addLearningExample(w.db, sam(w), { kind: "accepted_answer", prompt: "Q2 sign-off", response: "A2 kind regards" });
  const exported = await exportCompanyDataset(w.db, "acme");
  assert.equal(exported.rows.length, 2);

  const off = await setLearningConsent(w.db, owner(w), false);
  assert.equal(off.examplesDeleted, 2);
  assert.match(String(off.receiptCode), /^RCPT-/);
  assert.equal((await w.db.collection("learning_examples").get()).size, 0, "nothing is left in storage");
  await assert.rejects(() => exportCompanyDataset(w.db, "acme"), LearningError);
  const status = await learningStatus(w.db, "acme", exported.manifest);
  assert.equal(status.consent_enabled, false);
  assert.equal(status.revoked_hashes.length, 2, "everything that was exported is now revoked");
  assert.equal(JSON.stringify(await w.receipts("acme")).includes("Q1 greeting"), false, "receipts hold no content");
});

test("deleting a single example revokes it and an employee cannot delete a colleague's", async () => {
  const w = await consenting();
  const mine = await addLearningExample(w.db, sam(w), { kind: "accepted_answer", prompt: "Q mine", response: "A mine" });
  await assert.rejects(() => deleteLearningExample(w.db, w.acmeLee.tenant, mine.id), (e: unknown) => e instanceof LearningError && e.status === 404);
  await assert.rejects(() => deleteLearningExample(w.db, w.globexBoss.tenant, mine.id), LearningError);
  const exported = await exportCompanyDataset(w.db, "acme");
  await deleteLearningExample(w.db, sam(w), mine.id);
  assert.equal((await learningStatus(w.db, "acme", exported.manifest)).revoked_hashes.length, 1);
});

test("Rearvy's own dataset is product knowledge only: no company data, deterministic", () => {
  const first = buildRearvyDataset("2026-10-18T00:00:00.000Z");
  const second = buildRearvyDataset("2026-10-18T00:00:00.000Z");
  assert.equal(toJsonl(first.rows), toJsonl(second.rows), "the same every time");
  assert.ok(first.rows.length >= 12);
  assert.equal(first.manifest.kind, "rearvy");
  assert.deepEqual(first.manifest.example_hashes, []);
  assert.equal(first.manifest.tenant_hash, null);
  assert.ok(first.rows.every((row) => row.messages.length === 3 && row.messages[2].content.length > 20));
});

test("the CLI writes the files the training folder reads, under a hashed folder name, and re-checks them", async () => {
  const { mkdtemp, readFile, readdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const { parseArgs, runLearningCommand } = await import("@/lib/learning/cli");
  const w = await consenting();
  const kept = await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "Q-KEEP greet", response: "A-KEEP warm" });
  const dropped = await addLearningExample(w.db, owner(w), { kind: "owner_written", prompt: "Q-DROP sign", response: "A-DROP regards" });
  const out = await mkdtemp(path.join(tmpdir(), "learn-"));

  const exported = await runLearningCommand(w.db, parseArgs(["export", "--tenant", "acme", "--audience", "staff", "--out", out]));
  assert.equal(exported.dir.includes("acme"), false, "the folder name hides the company");
  assert.deepEqual((await readdir(exported.dir)).sort(), ["manifest.json", "train.jsonl"]);
  const lines = (await readFile(path.join(exported.dir, "train.jsonl"), "utf8")).trim().split("\n");
  assert.equal(lines.length, 2);
  assert.ok(lines.every((line) => JSON.parse(line).messages.length === 3));

  await deleteLearningExample(w.db, owner(w), dropped.id);
  const manifestPath = path.join(exported.dir, "manifest.json");
  const checked = await runLearningCommand(w.db, parseArgs(["status", "--tenant", "acme", "--manifest", manifestPath]));
  const status = JSON.parse(await readFile(path.join(checked.dir, "status.json"), "utf8"));
  assert.deepEqual(status.revoked_hashes, [subjectHash("acme", dropped.id)]);
  assert.equal(status.revoked_hashes.includes(subjectHash("acme", kept.id)), false);

  const rearvy = await runLearningCommand(w.db, parseArgs(["export", "--rearvy", "--out", out]));
  assert.ok(rearvy.message.includes("Rearvy product examples"));
  assert.throws(() => parseArgs(["export", "--bogus"]), /Unknown option/);
  assert.throws(() => parseArgs(["export", "--audience", "everyone"]), /audience/);
  assert.throws(() => parseArgs(["train"]), /Usage/);
});
