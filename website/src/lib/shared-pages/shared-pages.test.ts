import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { parseSharedPageContent, SharedPageError, SHARED_PAGE_LIMITS } from "./shared-page-model";
import {
  createSharedPage,
  deleteSharedPage,
  getSharedPageForViewer,
  isSharedPageToken,
  listSharedPages,
  setSharedPageVisibility,
  SHARE_LINK_DAYS,
} from "./shared-page-store";

const PAGE = {
  title: "Which laptop?",
  summary: "Three options for under $1,500.",
  blocks: [
    { type: "heading", text: "Shortlist" },
    {
      type: "comparison",
      options: [
        { name: "Aero 14", pros: ["Light"], cons: ["Pricey"], facts: [{ label: "Price", value: "$1,399" }], recommended: true, url: "https://example.com/aero" },
        { name: "Book 15", pros: ["Cheap"], cons: ["Heavy"], facts: [{ label: "Price", value: "$899" }] },
      ],
    },
    { type: "table", columns: ["Model", "Battery"], rows: [["Aero 14", "14 h"], ["Book 15", "9 h"]] },
    { type: "list", items: ["Check the return policy"] },
    { type: "callout", tone: "warning", text: "Prices change daily." },
    { type: "links", items: [{ label: "Review", url: "https://example.com/review" }] },
  ],
};

test("a well-formed page is accepted and normalised", () => {
  const page = parseSharedPageContent(PAGE);
  assert.equal(page.title, "Which laptop?");
  assert.equal(page.blocks.length, 6);
  const comparison = page.blocks[1];
  assert.ok(comparison.type === "comparison" && comparison.options[1].recommended === false, "defaults are filled in");
});

test("nothing that is not plain data and a web address gets through", () => {
  const bad: Array<[string, unknown]> = [
    ["no blocks", { title: "x", blocks: [] }],
    ["unknown block", { title: "x", blocks: [{ type: "html", text: "<script>alert(1)</script>" }] }],
    ["extra field", { title: "x", blocks: [{ type: "text", text: "a", onclick: "evil()" }] }],
    ["javascript link", { title: "x", blocks: [{ type: "links", items: [{ label: "a", url: "javascript:alert(1)" }] }] }],
    ["data link", { title: "x", blocks: [{ type: "links", items: [{ label: "a", url: "data:text/html,hi" }] }] }],
    ["link with password", { title: "x", blocks: [{ type: "links", items: [{ label: "a", url: "https://u:p@example.com" }] }] }],
    ["control characters", { title: "x", blocks: [{ type: "text", text: "a\u0000b" }] }],
    ["one option", { title: "x", blocks: [{ type: "comparison", options: [{ name: "a" }] }] }],
    ["wide table row", { title: "x", blocks: [{ type: "table", columns: ["a"], rows: [["1", "2"]] }] }],
    ["too many blocks", { title: "x", blocks: Array.from({ length: SHARED_PAGE_LIMITS.blocks + 1 }, () => ({ type: "text", text: "a" })) }],
    ["oversized text", { title: "x", blocks: [{ type: "text", text: "a".repeat(SHARED_PAGE_LIMITS.text + 1) }] }],
    ["not an object", "<b>hi</b>"],
  ];
  for (const [name, input] of bad) {
    assert.throws(() => parseSharedPageContent(input), SharedPageError, name);
  }
  // Tags in text are fine as data: they are only ever rendered as text.
  assert.doesNotThrow(() => parseSharedPageContent({ title: "x", blocks: [{ type: "text", text: "<b>bold</b> & more" }] }));
});

test("the whole page is bounded, not just each part", () => {
  const blocks = Array.from({ length: 30 }, () => ({ type: "text" as const, text: "x".repeat(3_000) }));
  assert.throws(() => parseSharedPageContent({ title: "x", blocks }), /too large/i);
});

test("a new page is private: its owner can open it and nobody else can", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const created = await createSharedPage(db, "alice", PAGE, "2026-10-02T10:00:00.000Z");
  assert.ok(isSharedPageToken(created.token));
  assert.equal(created.visibility, "private");

  const mine = await getSharedPageForViewer(db, created.token, "alice", "2026-10-02T10:01:00.000Z");
  assert.equal(mine?.isOwner, true);
  assert.equal(mine?.page.content.title, "Which laptop?");
  assert.ok(!JSON.stringify(mine).includes("user_id"), "the owner's id is never part of what a viewer receives");

  assert.equal(await getSharedPageForViewer(db, created.token, "bob"), null, "another account sees nothing");
  assert.equal(await getSharedPageForViewer(db, created.token, null), null, "nor does a visitor");
});

test("sharing is the owner's act, lasts a fixed time, and can be switched off", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { token } = await createSharedPage(db, "alice", PAGE, "2026-10-02T10:00:00.000Z");

  await assert.rejects(() => setSharedPageVisibility(db, "bob", token, "link"), /not found/i, "only the owner can share it");
  const on = await setSharedPageVisibility(db, "alice", token, "link", "2026-10-02T10:00:00.000Z");
  assert.equal(on.shared_until, new Date(Date.parse("2026-10-02T10:00:00.000Z") + SHARE_LINK_DAYS * 86_400_000).toISOString());

  const visitor = await getSharedPageForViewer(db, token, null, "2026-10-10T00:00:00.000Z");
  assert.equal(visitor?.isOwner, false);
  assert.equal(visitor?.shared, true);

  assert.equal(await getSharedPageForViewer(db, token, null, "2026-11-02T10:00:01.000Z"), null, "the link lapses by itself");
  assert.equal((await getSharedPageForViewer(db, token, "alice", "2026-11-02T10:00:01.000Z"))?.isOwner, true, "the owner still can");

  await setSharedPageVisibility(db, "alice", token, "link", "2026-10-02T10:00:00.000Z");
  await setSharedPageVisibility(db, "alice", token, "private");
  assert.equal(await getSharedPageForViewer(db, token, null, "2026-10-03T00:00:00.000Z"), null, "switched off");
});

test("a bad token never reaches the database, and only the owner can list or delete", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const { token } = await createSharedPage(db, "alice", PAGE);
  for (const bad of ["", "abc", "../../etc", null, undefined, 42, `${token}x`]) {
    assert.equal(await getSharedPageForViewer(db, bad, "alice"), null, String(bad));
  }
  await createSharedPage(db, "bob", { ...PAGE, title: "Bob's" });
  assert.deepEqual((await listSharedPages(db, "alice")).map((page) => page.title), ["Which laptop?"]);
  await assert.rejects(() => deleteSharedPage(db, "bob", token), /not found/i);
  await deleteSharedPage(db, "alice", token);
  assert.equal(await getSharedPageForViewer(db, token, "alice"), null);
});

test("a damaged record is a missing page, not a broken one", async () => {
  const db = new InMemoryFirestore().asFirestore();
  const token = "A".repeat(22);
  await db.collection(COLLECTIONS.SHARED_PAGES).doc(token).set({
    user_id: "alice",
    title: "x",
    content: { title: "x", blocks: [{ type: "html", text: "<script>" }] },
    visibility: "link",
    shared_until: "2099-01-01T00:00:00.000Z",
    created_at: "2026-10-02T10:00:00.000Z",
  });
  assert.equal(await getSharedPageForViewer(db, token, "alice"), null);
  assert.equal(await getSharedPageForViewer(db, token, null), null);
});
