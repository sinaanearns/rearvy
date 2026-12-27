import assert from "node:assert/strict";
import test from "node:test";

import { decodeFrames, encodeFrame, signTicket, verifyTicket } from "../live.mjs";

const SECRET = "s".repeat(40);
const NAME = "rearvy-abcdef123456";

test("a signed ticket names one computer and expires", () => {
  const ticket = signTicket(SECRET, NAME, Date.now() + 60_000);
  assert.equal(verifyTicket(SECRET, ticket), NAME);
  assert.equal(verifyTicket(SECRET, ticket, Date.now() + 120_000), null);
});

test("a forged, altered or foreign ticket is refused", () => {
  const ticket = signTicket(SECRET, NAME, Date.now() + 60_000);
  assert.equal(verifyTicket("t".repeat(40), ticket), null);
  const [payload, signature] = ticket.split(".");
  const swapped = Buffer.from(JSON.stringify({ n: "rearvy-someoneelse1", e: Date.now() + 60_000 })).toString("base64url");
  assert.equal(verifyTicket(SECRET, `${swapped}.${signature}`), null);
  assert.equal(verifyTicket(SECRET, `${payload}.`), null);
  assert.equal(verifyTicket(SECRET, "nonsense"), null);
  assert.equal(verifyTicket(SECRET, undefined), null);
});

function clientFrame(payload, opcode = 0x2) {
  const mask = Buffer.from([1, 2, 3, 4]);
  const body = Buffer.from(payload.map((byte, i) => byte ^ mask[i % 4]));
  const header = payload.length < 126 ? Buffer.from([0x80 | opcode, 0x80 | payload.length]) : Buffer.from([0x80 | opcode, 0x80 | 126, payload.length >> 8, payload.length & 255]);
  return Buffer.concat([header, mask, body]);
}

test("masked client frames decode, including when split across reads", () => {
  const payload = Array.from({ length: 300 }, (_, i) => i % 251);
  const wire = Buffer.concat([clientFrame([7, 8, 9]), clientFrame(payload)]);
  const first = decodeFrames(wire.subarray(0, 50));
  assert.equal(first.frames.length, 1);
  assert.deepEqual([...first.frames[0].payload], [7, 8, 9]);
  const second = decodeFrames(Buffer.concat([first.rest, wire.subarray(50)]));
  assert.equal(second.frames.length, 1);
  assert.deepEqual([...second.frames[0].payload], payload);
  assert.equal(second.rest.length, 0);
});

test("unmasked or oversized client frames are rejected", () => {
  assert.throws(() => decodeFrames(Buffer.from([0x82, 0x01, 0x00])));
  assert.throws(() => decodeFrames(Buffer.from([0x82, 0xff, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 1, 2, 3, 4])));
});

test("server frames carry short, medium and long payloads", () => {
  assert.deepEqual([...encodeFrame(Buffer.from([1, 2]))], [0x82, 2, 1, 2]);
  const medium = encodeFrame(Buffer.alloc(300));
  assert.equal(medium[1], 126);
  assert.equal(medium.readUInt16BE(2), 300);
  const long = encodeFrame(Buffer.alloc(70_000));
  assert.equal(long[1], 127);
  assert.equal(Number(long.readBigUInt64BE(2)), 70_000);
});
