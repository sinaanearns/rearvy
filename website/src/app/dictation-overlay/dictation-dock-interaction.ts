export type DictationDockPhase =
  | "idle"
  | "requesting"
  | "recording"
  | "transcribing"
  | "enhancing"
  | "done"
  | "error";

export type DictationDockInteractionPolicyInput = {
  pointerInside: boolean;
  pointerActive: boolean;
  phase: DictationDockPhase;
  voiceAgentActive: boolean;
};

export function getDictationDockInteractionPolicy({
  pointerInside,
  pointerActive,
  phase,
  voiceAgentActive,
}: DictationDockInteractionPolicyInput) {
  return {
    ignoreMouseEvents: !pointerInside && !pointerActive,
    scheduleAutoCollapse:
      !pointerInside && !pointerActive && phase === "idle" && !voiceAgentActive,
  };
}
