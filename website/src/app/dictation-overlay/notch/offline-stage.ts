/**
 * The offline bubble's life cycle. Going offline sends Maria to sleep (pink sky fading to a dark blue night);
 * coming back online wakes her for a moment before the normal notch returns.
 */
export type BubbleStage = "hidden" | "sleeping" | "waking";

/** How long the waking animation plays before the notch comes back. */
export const WAKE_MS = 1_600;

export function nextBubbleStage(stage: BubbleStage, online: boolean): BubbleStage {
  if (!online) return "sleeping";
  return stage === "sleeping" ? "waking" : stage;
}
