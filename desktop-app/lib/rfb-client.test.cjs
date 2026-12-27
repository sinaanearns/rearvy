"use strict";

const assert = require("node:assert/strict");
const net = require("node:net");
const { test } = require("node:test");

const { createRfbClient, keysymForChar, keysymsForCombo } = require("./rfb-client.cjs");

/** A pretend QEMU VNC server: 4x2 screen, security None, answers update requests with a raw frame. */
function fakeServer(received) {
  const width = 4;
  const height = 2;
  const server = net.createServer((socket) => {
    let stage = "version";
    let buffer = Buffer.alloc(0);
    socket.write("RFB 003.008\n");
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (stage === "version" && buffer.length >= 12) {
          buffer = buffer.subarray(12);
          socket.write(Buffer.from([1, 1]));
          stage = "security";
        } else if (stage === "security" && buffer.length >= 1) {
          buffer = buffer.subarray(1);
          socket.write(Buffer.from([0, 0, 0, 0]));
          stage = "init";
        } else if (stage === "init" && buffer.length >= 1) {
          buffer = buffer.subarray(1);
          const init = Buffer.alloc(24 + 4);
          init.writeUInt16BE(width, 0);
          init.writeUInt16BE(height, 2);
          init.writeUInt32BE(4, 20);
          init.write("test", 24);
          socket.write(init);
          stage = "run";
        } else if (stage === "run" && buffer.length >= 1) {
          const type = buffer[0];
          const size = type === 0 ? 20 : type === 2 ? 4 + 4 * buffer.readUInt16BE(2) : type === 3 ? 10 : type === 4 ? 8 : type === 5 ? 6 : 0;
          if (!size || buffer.length < size) return;
          const message = buffer.subarray(0, size);
          buffer = buffer.subarray(size);
          received.push(Buffer.from(message));
          if (type === 3) {
            const update = Buffer.alloc(4 + 12 + width * height * 4);
            update[0] = 0;
            update.writeUInt16BE(1, 2);
            update.writeUInt16BE(width, 8);
            update.writeUInt16BE(height, 10);
            for (let pixel = 0; pixel < width * height; pixel += 1) update.writeUInt32LE(0xff0000ff, 16 + pixel * 4);
            socket.write(update);
          }
        } else return;
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port })));
}

test("keys map to keysyms and combos keep their order", () => {
  assert.equal(keysymForChar("a"), 0x61);
  assert.equal(keysymForChar("\n"), 0xff0d);
  assert.equal(keysymForChar("€"), 0x01000000 | 0x20ac);
  assert.deepEqual(keysymsForCombo("ctrl+shift+t"), [0xffe3, 0xffe1, 0x74]);
  assert.deepEqual(keysymsForCombo("Enter"), [0xff0d]);
  assert.throws(() => keysymsForCombo("nonsense"), /Unknown key/);
});

test("connects, reads the screen and sends pointer and key events", async () => {
  const received = [];
  const { server, port } = await fakeServer(received);
  const client = createRfbClient({ port, toJpeg: async (bgra) => Buffer.from(bgra.subarray(0, 4)) });
  try {
    await client.connect();
    assert.deepEqual(client.size, { width: 4, height: 2 });
    const shot = await client.screenshot();
    assert.equal(shot.width, 4);
    assert.equal(Buffer.from(shot.jpegBase64, "base64").readUInt32LE(0), 0xff0000ff);

    await client.click(2, 1);
    await client.type("a");
    await client.press("ctrl+c");
    await new Promise((resolve) => setTimeout(resolve, 50));

    const pointers = received.filter((message) => message[0] === 5);
    assert.ok(pointers.some((message) => message[1] === 1 && message.readUInt16BE(2) === 2 && message.readUInt16BE(4) === 1), "left press at 2,1");
    const keys = received.filter((message) => message[0] === 4).map((message) => `${message[1]}:${message.readUInt32BE(4).toString(16)}`);
    assert.deepEqual(keys, ["1:61", "0:61", "1:ffe3", "1:63", "0:63", "0:ffe3"]);
  } finally {
    client.close();
    server.close();
  }
});

test("a screen that needs a password is refused plainly", async () => {
  const server = net.createServer((socket) => {
    socket.write("RFB 003.008\n");
    socket.once("data", () => socket.write(Buffer.from([1, 2])));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const client = createRfbClient({ port: server.address().port });
  try {
    await assert.rejects(client.connect(), /needs a password/);
  } finally {
    client.close();
    server.close();
  }
});
