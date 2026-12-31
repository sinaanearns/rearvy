"use strict";
const { execFile } = require("node:child_process");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { statfs } = require("node:fs/promises");

const script = readFileSync(path.join(__dirname, "windows-perception.ps1"), "utf8").replace(/^\uFEFF/, "");
const signatures = [Buffer.from("%PDF-"), Buffer.from([137,80,78,71,13,10,26,10]), Buffer.from([255,216,255])];
function validate(mode, bytes) {
  if (mode === "battery") return;
  if (!["speech", "ocr"].includes(mode) || !(bytes instanceof Uint8Array) || bytes.byteLength > 20 * 1024 * 1024)
    throw Error("Invalid input or file larger than 20 MB.");
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mode === "speech") {
    if (data.length <= 44 || data.toString("ascii", 0, 4) !== "RIFF" ||
        data.toString("ascii", 8, 12) !== "WAVE" || data.readUInt16LE(20) !== 1 ||
        data.readUInt16LE(34) !== 16) throw Error("Expected 16-bit PCM WAV audio.");
  } else if (!signatures.some(header => data.subarray(0, header.length).equals(header))) {
    throw Error("Choose a PDF, JPEG or PNG.");
  }
}
const busy = new Set();
async function runWindowsHelper(mode, bytes) {
  validate(mode, bytes);
  if (process.platform !== "win32" || busy.has(mode)) throw Error("Windows helper unavailable or busy.");
  busy.add(mode);
  try {
    // Only an allowlisted mode enters the fixed script. Binary input travels on stdin.
    const code = Buffer.from("& {\n" + script + "\n} " + mode, "utf16le").toString("base64");
    const exe = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    return await new Promise((resolve, reject) => {
      const child = execFile(exe, ["-NoProfile", "-NonInteractive", "-EncodedCommand", code],
        { windowsHide: true, timeout: 60000, maxBuffer: 512 * 1024, encoding: "utf8" },
        (error, output) => {
          if (error) reject(Error(mode === "ocr" ? "Windows OCR failed. Use an unlocked PDF up to 30 pages or a clear image." :
            mode === "speech" ? "Windows dictation failed. Check your installed speech language." : "Battery unavailable."));
          else resolve(output.trim());
        });
      child.stdin.on("error", () => {});
      child.stdin.end(bytes);
    });
  } finally { busy.delete(mode); }
}
async function deviceFact(kind) {
  const gib = value => (value / 1073741824).toFixed(1) + " GB";
  switch (kind) {
    case "battery": return runWindowsHelper("battery");
    case "memory": return gib(os.freemem()) + " of " + gib(os.totalmem()) + " RAM available.";
    case "storage": {
      const disk = await statfs(os.homedir());
      return gib(disk.bavail * disk.bsize) + " free on your Windows profile drive.";
    }
    case "time": return new Date().toLocaleTimeString();
    case "date": return new Date().toLocaleDateString(undefined, { dateStyle: "full" });
    default: throw Error("Unknown device question.");
  }
}
module.exports = { runWindowsHelper, validate, deviceFact };
