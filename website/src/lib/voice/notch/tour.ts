/**
 * "Give me a tour": Maria explains herself and points at her own controls
 * (Clicky's onboarding). Nothing here reads the screen; the pointer only
 * visits buttons of her own window, measured by the dock.
 */

const TOUR_PATTERNS: RegExp[] = [
  /\b(?:give|show|take) me (?:a |the |on a )?(?:quick |short |little )?(?:tour|walk-?through|intro|introduction)\b/,
  /\b(?:start|run|begin|do) (?:a |the )?(?:quick |short )?(?:tour|walk-?through|intro)\b/,
  /\bshow me around\b/,
  /\bhow (?:do|can) i use (?:you|maria)\b/,
  // Only as a whole question; "what can you do about this error" is not a tour.
  /^(?:so |hey maria,? |maria,? )?what (?:all )?can you do(?: for me)?[?.!]*$/,
  /\bwhat (?:are|do) (?:you|your) (?:features|abilities|capabilities)\b/,
];

export function isTourRequest(spoken: string): boolean {
  const text = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 200) return false;
  return TOUR_PATTERNS.some((pattern) => pattern.test(text));
}

export type TourPoint = { x: number; y: number } | null;
export type TourControls = { dictate: TourPoint; memory: TourPoint; openRearvy: TourPoint };
export type TourTarget = { x: number; y: number; label: string };

/** The spoken tour and the controls to point at, in the order she mentions them. */
export function buildTour(shortcutLabel: string, controls: TourControls): { text: string; targets: TourTarget[] } {
  const targets: TourTarget[] = [];
  if (controls.dictate) targets.push({ ...controls.dictate, label: `Dictate: hold ${shortcutLabel}` });
  if (controls.memory) targets.push({ ...controls.memory, label: "What I remember about you" });
  if (controls.openRearvy) targets.push({ ...controls.openRearvy, label: "Open the full Rearvy app" });
  const text = [
    "I'm Maria. I live in the notch at the top of your screen, and you can call me any time by saying Hey Maria.",
    `Hold ${shortcutLabel} to dictate into any app.`,
    "Ask me what something on your screen is, or where a button is, and I'll look and point to it.",
    "Hold Ctrl and Alt and circle something with the mouse; let go and I'll tell you what it is, then listen so you can talk back.",
    "Say teach me this and I'll walk you through it on your screen, drawing as I go. Ask me to explain anything with a diagram and I'll draw it over your desktop.",
    "Double-click my notch to see our history.",
    "Press Escape to stop my pointer.",
  ].join(" ");
  return { text, targets };
}
