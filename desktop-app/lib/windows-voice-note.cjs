const { execFile } = require("node:child_process");
const path = require("node:path");

const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const MAX_TEXT_LENGTH = 1200;
const speechScript = Buffer.from(`
  $ErrorActionPreference = 'Stop'
  Add-Type -AssemblyName System.Speech
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd()))
  $synth = [System.Speech.Synthesis.SpeechSynthesizer]::new()
  $wave = [IO.MemoryStream]::new()
  try {
    $synth.SetOutputToWaveStream($wave)
    $synth.Speak($text)
    $synth.SetOutputToNull()
    $wave.Position = 0
    $wave.CopyTo([Console]::OpenStandardOutput())
  } finally {
    $synth.Dispose()
    $wave.Dispose()
  }
`, "utf16le").toString("base64");

function createWindowsVoiceNoteRenderer() {
  let active = false;
  return async function render(text) {
    if (process.platform !== "win32" || active || typeof text !== "string" ||
        !text.trim() || text.length > MAX_TEXT_LENGTH) return null;

    active = true;
    try {
      return await new Promise(resolve => {
        const program = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
        const child = execFile(program, ["-NoProfile", "-NonInteractive", "-EncodedCommand", speechScript], {
          encoding: "buffer", windowsHide: true, timeout: 20_000, maxBuffer: MAX_AUDIO_BYTES,
        }, (error, wave) => {
          if (error || wave.length <= 44 || wave.toString("ascii", 0, 4) !== "RIFF" || wave.toString("ascii", 8, 12) !== "WAVE") {
            resolve(null);
          } else {
            resolve(new Uint8Array(wave));
          }
        });
        child.stdin.on("error", () => { /* execFile reports exit and timeout through its callback. */ });
        child.stdin.end(Buffer.from(text, "utf8").toString("base64"));
      });
    } finally {
      active = false;
    }
  };
}

module.exports = { createWindowsVoiceNoteRenderer };
