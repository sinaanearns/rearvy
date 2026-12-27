import assert from "node:assert/strict";
import test from "node:test";

import { annotateUngrounded, extractClaims, findUngroundedClaims } from "./grounding";

const kinds = (text: string) => extractClaims(text).map((claim) => `${claim.kind}:${claim.key}`);

test("phone numbers, emails and links are found, and spellings of the same detail match", () => {
  assert.deepEqual(kinds("Call (415) 555-0137 or +1 415-555-0137."), ["phone:4155550137"]);
  assert.deepEqual(kinds("Ring +44 20 7946 0958 today"), ["phone:2079460958"]);
  assert.deepEqual(kinds("Write to Sam.Jones@Acme.com"), ["email:sam.jones@acme.com"]);
  assert.deepEqual(kinds("See https://www.Acme.com/pricing/, thanks"), ["link:acme.com/pricing"]);
  assert.deepEqual(kinds("https://acme.com/a?x=1#top and https://acme.com/a"), ["link:acme.com/a"]);
});

test("things that look numeric but are not phone numbers are left alone", () => {
  for (const text of [
    "Order 4155550137 shipped",
    "Placed on 2026-10-02 at 14:30",
    "Version 1.2.3.4 is out",
    "That is 1234567890123 ms",
    "It costs $1,200.50",
    "ID 555-12-3456",
  ]) {
    assert.deepEqual(kinds(text), [], text);
  }
});

test("an email inside a link is the link's business, not a second claim", () => {
  assert.deepEqual(kinds("https://acme.com/u/sam@acme.com"), ["link:acme.com/u/sam@acme.com"]);
});

test("a detail that was in the evidence is grounded, however it is written", () => {
  const evidence = [
    "Result: Luigi's Pizza, tel (415) 555-0137, hello@luigis.example, https://www.luigis.example/menu",
    JSON.stringify({ phone: "+1 415 555 0137" }),
  ];
  const answer = "Luigi's is on 415.555.0137, email HELLO@luigis.example, menu at https://luigis.example/menu/";
  assert.deepEqual(findUngroundedClaims(answer, evidence), []);
});

test("an invented number, email or deep link is flagged", () => {
  const evidence = ["Luigi's Pizza, tel (415) 555-0137, site https://luigis.example"];
  const answer = [
    "Call 415-555-9999.",
    "Email owner@luigis.example.",
    "Reserve at https://luigis.example/reserve/tonight.",
    "Front page https://luigis.example is fine.",
  ].join(" ");
  assert.deepEqual(
    findUngroundedClaims(answer, evidence).map((claim) => claim.text),
    ["https://luigis.example/reserve/tonight", "owner@luigis.example", "415-555-9999"]
  );
});

test("a site that was never seen is flagged even as a front page, but a bare domain mention counts as seen", () => {
  assert.equal(findUngroundedClaims("Try https://nowhere.example", ["no links here"]).length, 1);
  assert.equal(findUngroundedClaims("Try https://acme.com", ["I work at acme.com"]).length, 0);
});

test("annotating adds one plain note, lists at most five, and never changes the answer", () => {
  const clean = annotateUngrounded("All good, call 415-555-0137.", ["tel 415-555-0137"]);
  assert.equal(clean.text, "All good, call 415-555-0137.");
  assert.deepEqual(clean.ungrounded, []);

  const many = Array.from({ length: 8 }, (_, index) => `p${index}@x.example`).join(" ");
  const result = annotateUngrounded(`Here: ${many}`, []);
  assert.ok(result.text.startsWith(`Here: ${many}`), "the answer is untouched");
  assert.match(result.text, /Not verified: I could not find email p0@x\.example/);
  assert.match(result.text, /and 3 more/);
  assert.equal(result.ungrounded.length, 8);
});

test("hostile input stays cheap", () => {
  const started = Date.now();
  annotateUngrounded("a".repeat(2_000_000) + " 555-123-4567", ["b".repeat(2_000_000)]);
  annotateUngrounded(Array.from({ length: 50_000 }, (_, index) => `u${index}@x.example`).join(" "), []);
  // Hyphen- and dot-heavy runs are the classic way to make a naive pattern rescan itself.
  annotateUngrounded("a-".repeat(100_000) + "@x.example", ["a-".repeat(100_000), "a.".repeat(100_000)]);
  annotateUngrounded("1 ".repeat(100_000), ["9".repeat(100_000)]);
  assert.ok(Date.now() - started < 3_000);
});
