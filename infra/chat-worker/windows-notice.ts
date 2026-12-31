// Presentation only. Client headers are not authentication or authorization.
const notice = "**Rearvy for Windows needs a one-time update.** [Download the Windows installer](https://www.rearvy.com/downloads/RearvyUserSetup-x64.exe), close Rearvy and run it once to restore automatic updates.";
const cookie = "rearvy_windows_feed_059=1";
const windowsClient = /^Mozilla\/5\.0 \(Windows NT \d+\.\d+(?:; [^()]+)?\) AppleWebKit\/[\d.]+ \(KHTML, like Gecko\) rearvy-desktop\/0\.(0|1)\.(0|[1-9]\d{0,8}) Chrome\/[\d.]+ Electron\/[\d.]+ Safari\/[\d.]+$/;

type ChatBody = { desktopPlatform?: unknown; surface?: unknown; messages?: unknown };

// Older clients echo UI text parts on later turns. Remove only our own
// standalone notice and leave user-authored text and the actual reply intact.
export function removeWindowsNotice(body: ChatBody | null): boolean {
  if (!Array.isArray(body?.messages)) return false;
  let found = false;
  for (const message of body.messages.slice(-20)) {
    if (message?.role !== "assistant" || !Array.isArray(message.parts)) continue;
    const first = message.parts[0];
    if (first?.type === "text" && first.text === notice && message.parts.length > 1) {
      message.parts.shift();
      found = true;
    }
  }
  return found;
}

export function windowsNoticeEvents(req: Request, body: ChatBody | null, headers: Headers) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(req.headers.get("origin") ?? "") || req.headers.get("x-rearvy-desktop") !== "1" || body?.desktopPlatform !== "win32" ||
      (body.surface !== undefined && body.surface !== "chat") ||
      req.headers.get("cookie")?.split(";").some(part => part.trim() === cookie)) return [];
  const match = windowsClient.exec(req.headers.get("user-agent") ?? "");
  if (!match || (match[1] === "1" && Number(match[2]) > 58)) return [];
  // The packaged same-origin proxy stores this locally. No device identifier.
  headers.append("Set-Cookie", cookie + "; Path=/api/chat; Max-Age=604800; HttpOnly; SameSite=Strict");
  const id = crypto.randomUUID();
  return [
    { type: "text-start", id },
    { type: "text-delta", id, delta: notice },
    { type: "text-end", id },
  ];
}
