/**
 * Voice commands for "help when I'm stuck" (Flippy's help mode). It is opt-in
 * and per app: the desktop app counts keys and clicks (never which ones) and
 * reads only the foreground app's name. The screen is read only after the user
 * presses Help on the nudge.
 */

export type HelpModeCommand = { type: "on"; app: string | null } | { type: "off" };
export type HelpModeResult = { ok: boolean; enabled?: boolean; app?: string; reason?: string } | null | undefined;

const FILLER = /\b(?:please|for me|right now|now|okay|ok|thanks|thank you)\b.*$/;
const NOT_AN_APP = new Set(["this", "this app", "here", "it", "that", "that app", "the app", "my app", "the current app", "whatever i'm using", "whatever im using"]);

function normalize(spoken: string): string {
  return spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[.!?,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanApp(raw: string | undefined): string | null {
  const app = (raw ?? "").replace(FILLER, "").trim().replace(/[.!?,]+$/g, "").trim();
  if (app.length < 2 || NOT_AN_APP.has(app)) return null;
  return app
    .split(" ")
    .map((word) => (word.length <= 3 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)))
    .join(" ");
}

const STUCK = String.raw`(?:i'm|i am|im|i get|i got|i'm getting)\s+stuck`;
const ON_PATTERNS: RegExp[] = [
  // The more specific "watch X and help me" must be tried before the general forms.
  /\b(?:watch|keep an eye on)\s+(.+?)\s+(?:and\s+)?(?:help|offer)(?: me)?(?: if| when)?(?:\s+i(?:'m| am)? stuck)?$/,
  new RegExp(String.raw`\b(?:help|assist)(?: me)?\s+(?:when|if|whenever)\s+${STUCK}(?:\s+(?:in|on|with|using|inside)\s+(.+))?$`),
  new RegExp(String.raw`\b(?:offer|give)(?: me)?\s+(?:a hand|help)\s+(?:when|if|whenever)\s+${STUCK}(?:\s+(?:in|on|with|using|inside)\s+(.+))?$`),
  /\b(?:turn on|enable|start|switch on)\s+help mode(?:\s+(?:in|for|on)\s+(.+))?$/,
];
const OFF_PATTERNS: RegExp[] = [
  /\b(?:stop|quit|no more|don't|do not)\s+(?:helping|offering help|offering a hand|asking if i need (?:a )?(?:hand|help)|watching)\b/,
  /\b(?:turn off|disable|switch off|stop)\s+help mode\b/,
  /\bdon'?t (?:ask|offer)(?: me)?(?: if i need (?:a )?(?:hand|help))?\s*(?:anymore|any more)?$/,
];

export function parseHelpModeCommand(spoken: string): HelpModeCommand | null {
  const text = normalize(spoken);
  if (!text || text.length > 200) return null;
  if (OFF_PATTERNS.some((pattern) => pattern.test(text))) return { type: "off" };
  for (const pattern of ON_PATTERNS) {
    const match = pattern.exec(text);
    if (match) return { type: "on", app: cleanApp(match[1]) };
  }
  return null;
}

export const HELP_MODE_PRIVACY =
  "I only count your keys and clicks, never what you type, and I only look at your screen if you press Help.";

/** What Maria says back, in plain words. */
export function describeHelpModeResult(command: HelpModeCommand, result: HelpModeResult): string {
  if (!result) return "Help mode needs the Rearvy desktop app.";
  if (command.type === "off") {
    return result.ok ? "Okay, I've stopped offering help. I'm not watching any app now." : "I couldn't turn that off. Please try again.";
  }
  if (result.ok) {
    return `Okay. I'll offer a hand if you seem stuck in ${result.app ?? "that app"}. ${HELP_MODE_PRIVACY}`;
  }
  switch (result.reason) {
    case "screen_permission_required":
      return "Allow screen context in Rearvy voice setup first, then ask me again.";
    case "no_app":
      return "Which app should I watch? Say help me when I'm stuck in, and then the app's name.";
    default:
      return "I couldn't turn on help mode just now. Please try again.";
  }
}

/** The request sent when the user presses Help: it goes the same way as any "what's on my screen" question. */
export function helpRequestText(app: string): string {
  const name = app.trim().slice(0, 40) || "this app";
  return `I'm stuck in ${name}. Look at my screen, work out what I'm trying to do, and point to the next step.`;
}
