const REQUEST_PREFIX = /^(?:(?:hey\s+)?maria\s+)?(?:(?:please|okay|ok|just)\s+)*(?:(?:can|could|would|will)\s+you\s+(?:please\s+)?|(?:i\s+want|i'd\s+like)\s+you\s+to\s+|go\s+ahead\s+and\s+)?(?:please\s+|just\s+)*/;
const ACTION_REFERENCE = /^(?:move|drag|drop|put|place|merge|combine|join|group|add|insert|attach)\s+(?:this|that|these|those)\b/;
const TEMPORAL_REFERENCE = /^(?:morning|afternoon|evening|week|month|year|time|way|much|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/;

/** A request to act on the item(s) the user is pointing at, rather than a card reply. */
export function isPointingActionRequest(spoken: string): boolean {
  const text = spoken.normalize("NFKC").toLowerCase()
    .replace(/[‘’]/g, "'").replace(/[,.!?;:]/g, " ").replace(/\s+/g, " ").trim();
  if (!text || text.length > 400) return false;

  // Restrict this to a command or a polite request. Quoting a command or
  // describing a past action must not capture the screen.
  const command = text.replace(REQUEST_PREFIX, "");
  const reference = ACTION_REFERENCE.exec(command);
  return Boolean(reference && !TEMPORAL_REFERENCE.test(command.slice(reference[0].length).trimStart()));
}
