import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { resolvePersonalRoots, searchLocalFiles, titleForMatches } from "./search";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-files-"));
  const write = async (relative: string, content = "x", mtime?: Date) => {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    if (mtime) await fs.utimes(target, mtime, mtime);
    return target;
  };
  return { root, write, cleanup: () => fs.rm(root, { recursive: true, force: true }) };
}

test("a query matches file names and the folders above them", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write("2025 Tax Returns/2025 Form 1040 Return.pdf");
    await write("2025 Tax Returns/2025 Form W-2 Statement.pdf");
    await write("2025 Tax Returns/notes.txt");
    await write("Photos/beach.jpg");
    await write("Work/budget-2025.xlsx");

    const result = await searchLocalFiles({ roots: [root], query: "2025 tax returns" });
    assert.equal(result.total, 3);
    assert.deepEqual(result.matches.map((match) => match.name).sort(), [
      "2025 Form 1040 Return.pdf",
      "2025 Form W-2 Statement.pdf",
      "notes.txt",
    ]);
    assert.equal(titleForMatches(result.matches, "2025 tax returns"), "2025 Tax Returns");
  } finally {
    await cleanup();
  }
});

test("every word must match, and matching ignores case and punctuation", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write("Invoice_Acme-2026.PDF");
    await write("Invoice_Other.pdf");
    const result = await searchLocalFiles({ roots: [root], query: "invoice ACME" });
    assert.deepEqual(result.matches.map((match) => match.name), ["Invoice_Acme-2026.PDF"]);
  } finally {
    await cleanup();
  }
});

test("extension and recency filters apply", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write("old.pdf", "x", new Date("2020-01-01T00:00:00Z"));
    await write("new.pdf", "x", new Date("2026-09-01T00:00:00Z"));
    await write("new.docx", "x", new Date("2026-09-01T00:00:00Z"));

    const pdfs = await searchLocalFiles({ roots: [root], extensions: [".PDF"] });
    assert.deepEqual(pdfs.matches.map((match) => match.name).sort(), ["new.pdf", "old.pdf"]);

    const recent = await searchLocalFiles({ roots: [root], extensions: ["pdf"], modifiedAfter: new Date("2026-01-01T00:00:00Z") });
    assert.deepEqual(recent.matches.map((match) => match.name), ["new.pdf"]);
  } finally {
    await cleanup();
  }
});

test("results report size and modified time, best match first, newest first on ties", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write("deck-old.pdf", "12345", new Date("2026-01-01T00:00:00Z"));
    await write("deck-new.pdf", "1234567890", new Date("2026-06-01T00:00:00Z"));
    const result = await searchLocalFiles({ roots: [root], query: "deck" });
    assert.deepEqual(result.matches.map((match) => match.name), ["deck-new.pdf", "deck-old.pdf"]);
    assert.equal(result.matches[0].sizeBytes, 10);
    assert.equal(result.matches[0].modifiedAt, "2026-06-01T00:00:00.000Z");
  } finally {
    await cleanup();
  }
});

test("the limit caps the list but the total is still reported", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    for (let i = 0; i < 12; i += 1) await write(`report-${i}.pdf`);
    const result = await searchLocalFiles({ roots: [root], query: "report", limit: 5 });
    assert.equal(result.matches.length, 5);
    assert.equal(result.total, 12);
  } finally {
    await cleanup();
  }
});

test("hidden, build and system folders are not searched", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write(".git/secret-plan.pdf");
    await write("node_modules/pkg/plan.pdf");
    await write("AppData/plan.pdf");
    await write("visible/plan.pdf");
    await write(".hidden-file-plan.pdf");
    const result = await searchLocalFiles({ roots: [root], query: "plan" });
    assert.deepEqual(result.matches.map((match) => path.relative(root, match.path)), [path.join("visible", "plan.pdf")]);
  } finally {
    await cleanup();
  }
});

test("symlinks are never followed", async (t) => {
  const { root, write, cleanup } = await fixture();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-outside-"));
  try {
    await fs.writeFile(path.join(outside, "outside-plan.pdf"), "x");
    await write("inside/plan.pdf");
    try {
      await fs.symlink(outside, path.join(root, "link"), "junction");
    } catch {
      t.skip("symlinks are not permitted on this machine");
      return;
    }
    const result = await searchLocalFiles({ roots: [root], query: "plan" });
    assert.deepEqual(result.matches.map((match) => match.name), ["plan.pdf"]);
  } finally {
    await cleanup();
    await fs.rm(outside, { recursive: true, force: true });
  }
});

test("depth is bounded", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write("a/b/c/deep.pdf");
    await write("shallow.pdf");
    const result = await searchLocalFiles({ roots: [root], query: "pdf", maxDepth: 1 });
    assert.deepEqual(result.matches.map((match) => match.name), ["shallow.pdf"]);
  } finally {
    await cleanup();
  }
});

test("the scan stops on its entry budget and says so", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    for (let i = 0; i < 30; i += 1) await write(`f${i}.txt`);
    const result = await searchLocalFiles({ roots: [root], maxEntries: 10 });
    assert.equal(result.truncated, true);
    assert.ok(result.scanned <= 10);
  } finally {
    await cleanup();
  }
});

test("the scan stops on its time budget", async () => {
  const { root, write, cleanup } = await fixture();
  try {
    await write("a.txt");
    let clock = 0;
    const result = await searchLocalFiles({ roots: [root], budgetMs: 100, now: () => (clock += 200) });
    assert.equal(result.truncated, true);
  } finally {
    await cleanup();
  }
});

test("a missing root is skipped without failing", async () => {
  const result = await searchLocalFiles({ roots: [path.join(os.tmpdir(), "rearvy-does-not-exist-xyz")], query: "x" });
  assert.deepEqual(result.matches, []);
  assert.equal(result.truncated, false);
});

test("resolvePersonalRoots returns only folders that exist and de-duplicates", async () => {
  const { root, cleanup } = await fixture();
  try {
    await fs.mkdir(path.join(root, "Documents"));
    await fs.mkdir(path.join(root, "Downloads"));
    const roots = await resolvePersonalRoots(["documents", "desktop", "downloads"], root, null);
    assert.deepEqual(roots, [path.join(root, "Documents"), path.join(root, "Downloads")]);

    const withSame = await resolvePersonalRoots(["documents"], root, root);
    assert.deepEqual(withSame, [path.join(root, "Documents")]);
  } finally {
    await cleanup();
  }
});

test("titleForMatches falls back to the query when files are spread across folders", () => {
  const match = (p: string) => ({ name: path.basename(p), path: p, isDirectory: false, sizeBytes: 1, modifiedAt: "2026-01-01T00:00:00.000Z" });
  assert.equal(titleForMatches([match("/a/x.pdf"), match("/b/y.pdf")], "deck"), "Results for “deck”");
  assert.equal(titleForMatches([], undefined), "Files");
});
