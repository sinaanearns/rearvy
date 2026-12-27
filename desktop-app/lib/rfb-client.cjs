"use strict";

/**
 * A small VNC (RFB 3.8) client: just enough to look at a virtual machine's screen and drive it with a mouse and a
 * keyboard. It speaks to QEMU's built-in VNC server (security "None", Raw encoding), which is what the Windows
 * computer exposes on 127.0.0.1 only. Nothing here touches the network beyond that one loopback socket.
 */

const net = require("node:net");

const KEYSYMS = {
  enter: 0xff0d, return: 0xff0d, tab: 0xff09, escape: 0xff1b, esc: 0xff1b, backspace: 0xff08, delete: 0xffff, del: 0xffff,
  space: 0x20, home: 0xff50, end: 0xff57, pageup: 0xff55, pagedown: 0xff56, insert: 0xff63,
  left: 0xff51, up: 0xff52, right: 0xff53, down: 0xff54, arrowleft: 0xff51, arrowup: 0xff52, arrowright: 0xff53, arrowdown: 0xff54,
  shift: 0xffe1, ctrl: 0xffe3, control: 0xffe3, alt: 0xffe9, win: 0xffeb, super: 0xffeb, meta: 0xffeb, cmd: 0xffeb,
};
for (let n = 1; n <= 12; n += 1) KEYSYMS[`f${n}`] = 0xffbd + n;

/** The X11 keysym for one typed character. Latin-1 maps to itself; everything else uses the Unicode range. */
function keysymForChar(char) {
  const code = char.codePointAt(0);
  if (char === "\n") return KEYSYMS.enter;
  if (char === "\t") return KEYSYMS.tab;
  return code < 0x100 ? code : 0x01000000 | code;
}

/** "ctrl+shift+t" -> keysyms in press order. A single character or key name gives one. */
function keysymsForCombo(combo) {
  const parts = String(combo).split("+").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) throw new Error("Press a key.");
  return parts.map((part) => {
    const named = KEYSYMS[part.toLowerCase()];
    if (named !== undefined) return named;
    if ([...part].length === 1) return keysymForChar(part);
    throw new Error(`Unknown key: ${part}`);
  });
}

function createRfbClient({ host = "127.0.0.1", port = 5900, connectTimeoutMs = 8000, toJpeg } = {}) {
  let socket = null;
  let buffer = Buffer.alloc(0);
  let waiter = null;
  let width = 0;
  let height = 0;
  let frame = null; // BGRA, width * height * 4
  let frameVersion = 0;
  let updateWaiters = [];
  let closed = false;

  function fail(error) {
    closed = true;
    const pending = waiter;
    waiter = null;
    pending?.reject(error);
    for (const entry of updateWaiters) entry.reject(error);
    updateWaiters = [];
  }

  /** Resolves with exactly `count` bytes from the stream. */
  function read(count) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error("The Windows computer's screen is not connected."));
      waiter = { count, resolve, reject };
      pump();
    });
  }
  function pump() {
    if (waiter && buffer.length >= waiter.count) {
      const { count, resolve } = waiter;
      waiter = null;
      const chunk = buffer.subarray(0, count);
      buffer = buffer.subarray(count);
      resolve(chunk);
    }
  }

  async function readMessages() {
    try {
      for (;;) {
        const type = (await read(1))[0];
        if (type === 0) {
          const header = await read(3);
          const rects = header.readUInt16BE(1);
          for (let index = 0; index < rects; index += 1) {
            const rect = await read(12);
            const x = rect.readUInt16BE(0);
            const y = rect.readUInt16BE(2);
            const w = rect.readUInt16BE(4);
            const h = rect.readUInt16BE(6);
            const encoding = rect.readInt32BE(8);
            if (encoding === 0) {
              const pixels = await read(w * h * 4);
              for (let row = 0; row < h; row += 1) {
                pixels.copy(frame, ((y + row) * width + x) * 4, row * w * 4, (row + 1) * w * 4);
              }
            } else if (encoding === -223) {
              // DesktopSize: the screen changed size; the next full update refills it.
              width = w;
              height = h;
              frame = Buffer.alloc(w * h * 4);
            } else if (encoding === -239 || encoding === -240) {
              // Cursor pseudo-encodings are never requested, but skipping one needs its size.
              throw new Error("The screen sent an update the computer does not understand.");
            } else {
              throw new Error(`The screen used an unsupported encoding (${encoding}).`);
            }
          }
          frameVersion += 1;
          const ready = updateWaiters;
          updateWaiters = [];
          for (const entry of ready) entry.resolve();
        } else if (type === 1) {
          const head = await read(5);
          const colours = head.readUInt16BE(3);
          await read(colours * 6);
        } else if (type === 2) {
          // Bell: nothing to do.
        } else if (type === 3) {
          const head = await read(7);
          await read(head.readUInt32BE(3));
        } else {
          throw new Error(`Unknown screen message (${type}).`);
        }
      }
    } catch (error) {
      fail(error);
    }
  }

  async function connect() {
    socket = net.createConnection({ host, port });
    socket.setNoDelay(true);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      pump();
    });
    socket.on("error", fail);
    socket.on("close", () => fail(new Error("The Windows computer's screen closed.")));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The Windows computer's screen did not answer.")), connectTimeoutMs);
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const version = (await read(12)).toString("latin1");
    if (!version.startsWith("RFB ")) throw new Error("That is not a VNC screen.");
    socket.write("RFB 003.008\n");
    const typeCount = (await read(1))[0];
    if (typeCount === 0) {
      const reasonLength = (await read(4)).readUInt32BE(0);
      throw new Error((await read(reasonLength)).toString("utf8"));
    }
    const types = [...(await read(typeCount))];
    if (!types.includes(1)) throw new Error("The Windows computer's screen needs a password this app does not have.");
    socket.write(Buffer.from([1]));
    if ((await read(4)).readUInt32BE(0) !== 0) throw new Error("The Windows computer's screen refused the connection.");
    socket.write(Buffer.from([1])); // ClientInit: share the screen
    const init = await read(24);
    width = init.readUInt16BE(0);
    height = init.readUInt16BE(2);
    await read(init.readUInt32BE(20)); // the desktop's name, which is not needed
    frame = Buffer.alloc(width * height * 4);

    // 32 bits per pixel, little endian, B G R in memory: the layout Electron's bitmap images expect.
    const format = Buffer.alloc(20);
    format[0] = 0;
    format[4] = 32;
    format[5] = 24;
    format[6] = 0;
    format[7] = 1;
    format.writeUInt16BE(255, 8);
    format.writeUInt16BE(255, 10);
    format.writeUInt16BE(255, 12);
    format[14] = 16;
    format[15] = 8;
    format[16] = 0;
    socket.write(format);
    const encodings = Buffer.alloc(8 + 4);
    encodings[0] = 2;
    encodings.writeUInt16BE(2, 2);
    encodings.writeInt32BE(0, 4); // Raw
    encodings.writeInt32BE(-223, 8); // DesktopSize
    socket.write(encodings);
    void readMessages();
  }

  function requestUpdate(incremental) {
    const message = Buffer.alloc(10);
    message[0] = 3;
    message[1] = incremental ? 1 : 0;
    message.writeUInt16BE(width, 6);
    message.writeUInt16BE(height, 8);
    socket.write(message);
  }

  function nextUpdate(timeoutMs) {
    return new Promise((resolve, reject) => {
      const entry = { resolve: () => { clearTimeout(timer); resolve(); }, reject: (error) => { clearTimeout(timer); reject(error); } };
      const timer = setTimeout(() => {
        updateWaiters = updateWaiters.filter((candidate) => candidate !== entry);
        reject(new Error("The Windows computer's screen did not update."));
      }, timeoutMs);
      updateWaiters.push(entry);
    });
  }

  /** The whole screen right now, as a JPEG (base64) when an encoder is given, otherwise as raw BGRA. */
  async function screenshot({ timeoutMs = 6000, quality = 70 } = {}) {
    if (closed) throw new Error("The Windows computer's screen is not connected.");
    const updated = nextUpdate(timeoutMs);
    requestUpdate(false);
    await updated;
    const bgra = Buffer.from(frame);
    if (!toJpeg) return { width, height, bgra };
    return { width, height, jpegBase64: (await toJpeg(bgra, width, height, quality)).toString("base64") };
  }

  function clamp(value, max) {
    return Math.max(0, Math.min(max - 1, Math.round(value)));
  }
  function pointer(x, y, mask) {
    const message = Buffer.alloc(6);
    message[0] = 5;
    message[1] = mask;
    message.writeUInt16BE(clamp(x, width), 2);
    message.writeUInt16BE(clamp(y, height), 4);
    socket.write(message);
  }
  function key(keysym, down) {
    const message = Buffer.alloc(8);
    message[0] = 4;
    message[1] = down ? 1 : 0;
    message.writeUInt32BE(keysym >>> 0, 4);
    socket.write(message);
  }
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  const api = {
    connect,
    get size() {
      return { width, height };
    },
    get connected() {
      return !closed && socket !== null;
    },
    get frameVersion() {
      return frameVersion;
    },
    screenshot,
    move: async (x, y) => pointer(x, y, 0),
    async click(x, y, { button = "left", count = 1 } = {}) {
      const mask = button === "right" ? 4 : button === "middle" ? 2 : 1;
      pointer(x, y, 0);
      for (let index = 0; index < count; index += 1) {
        pointer(x, y, mask);
        await sleep(40);
        pointer(x, y, 0);
        await sleep(60);
      }
    },
    async scroll(x, y, direction, amount = 3) {
      const mask = direction === "up" ? 8 : 16;
      pointer(x, y, 0);
      for (let index = 0; index < amount; index += 1) {
        pointer(x, y, mask);
        pointer(x, y, 0);
        await sleep(30);
      }
    },
    async drag(from, to) {
      pointer(from.x, from.y, 0);
      pointer(from.x, from.y, 1);
      await sleep(80);
      pointer(to.x, to.y, 1);
      await sleep(80);
      pointer(to.x, to.y, 0);
    },
    async type(text) {
      for (const char of String(text)) {
        const keysym = keysymForChar(char);
        key(keysym, true);
        key(keysym, false);
        await sleep(12);
      }
    },
    async press(combo) {
      const symbols = keysymsForCombo(combo);
      for (const symbol of symbols) key(symbol, true);
      await sleep(40);
      for (const symbol of [...symbols].reverse()) key(symbol, false);
    },
    close() {
      closed = true;
      socket?.destroy();
    },
  };
  return api;
}

module.exports = { createRfbClient, keysymForChar, keysymsForCombo };
