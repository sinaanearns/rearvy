import "server-only";
import { spawn } from "node:child_process";
import { synthesizeMariaSpeechMp3Base64 } from "../voice/speech-synthesis";

const speak = String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
$stream=New-Object System.IO.MemoryStream
try{
 $voice.Rate=1
 $voice.SetOutputToWaveStream($stream)
 $voice.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())))
 $voice.SetOutputToNull()
 [Console]::Write([Convert]::ToBase64String($stream.ToArray()))
}finally{$voice.Dispose();$stream.Dispose()}
`;
export async function narration(text: string) {
  if (!text.trim() || text.length > 1000) throw Error("Invalid script");
  if (process.platform === "win32" && process.env.MOTION_CLOUD_VOICE !== "1") {
    // No command interpolation. Text is spoken as plain text, never SSML.
    const wav = await new Promise<string>((resolve, reject) => {
      const child = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", speak],
        { windowsHide: true, timeout: 30000 },
      );
      let content = "";
      child.on("error", reject);
      child.stdin.on("error", reject);
      child.stderr.resume();
      child.stdout.on("data", (chunk) => {
        content += chunk;
        if (content.length > 16000000) child.kill();
      });
      child.on("close", (code) =>
        code === 0 && content
          ? resolve(content)
          : reject(Error("Windows voice unavailable")),
      );
      child.stdin.end(Buffer.from(text).toString("base64"));
    });
    return { data: wav, type: "audio/wav" };
  }
  const mp3 = await synthesizeMariaSpeechMp3Base64(text);
  if (!mp3) throw Error("Voice service unavailable");
  return { data: mp3, type: "audio/mpeg" };
}
