/**
 * Recurring worker controls are opt-in for the current message. This is a
 * conservative command check, not schedule parsing: the owner still selects
 * interval mode and its cadence before submitting. Unclear requests stay chat.
 */
export function explicitlyRequestsWorkerSchedule(instruction: string): boolean {
  const text = instruction
    .replace(/[“”]/g, '"')
    .replace(/’/g, "'")
    .replace(/"[^"\n]*"|`[^`\n]*`/g, "")
    .trim();
  if (!text) return false;
  if (/^(?:what|why|how|when|where|who|which|is|are|does|did|explain|describe|tell me|show me|imagine|suppose|for example)\b/i.test(text)) return false;
  const command = text.replace(/^(?:(?:please|pls|can you|could you|would you|will you|i want you to|i need you to)\s+)+/i, "");
  // Withheld scheduling permission never unlocks recurring work. Unrelated
  // boundaries ("never send it") do not cancel an explicit schedule request.
  if (/^(?:don't|dont|do not|never|stop|cancel|remove|disable)\b/i.test(command)) return false;
  if (/\b(?:don't|dont|do not|never)\s+(?:(?:ever|automatically)\s+)?(?:schedul\w*|reschedul\w*|repeat\w*)\b/i.test(text)) return false;
  if (/\b(?:if|unless|only after)\b|\buntil\s+(?:i|we|the user|the owner)\s+(?:say|ask|approve|confirm|authorize)\b/i.test(text)) return false;
  if (/^(?:schedule|reschedule|repeat)\b/i.test(command)) return true;
  if (/^(?:set up|create|start)\b[\s\S]*\b(?:recurring|scheduled|routine)\b/i.test(command)) return true;

  const work = /^(?:check|monitor|watch|track|run|research|find|search|draft|write|prepare|generate|analy[sz]e|review|report|send|collect|summari[sz]e)\b/i;
  const cadence = /\b(?:every|each)\s+(?:(?:\d+|one|two|three|four|five|fifteen|thirty|sixty)\s+)?(?:minutes?|hours?|days?|weeks?|months?|weekdays?|weekends?|mornings?|evenings?|nights?|mondays?|tuesdays?|wednesdays?|thursdays?|fridays?|saturdays?|sundays?)\b|\b(?:daily|hourly|weekly|monthly|nightly)\s*(?:[.!?]|$|at\b)/i;
  return work.test(command) && cadence.test(command);
}

/** A previous interval selection cannot schedule a new, ordinary message. */
export function resolveWorkerSendMode<T extends "chat" | "continuous" | "interval" | "manual">(
  mode: T,
  instruction: string
): T | "chat" {
  return mode === "interval" && !explicitlyRequestsWorkerSchedule(instruction) ? "chat" : mode;
}
