// Only explicit preferences in a known dimension supersede one another.
// Unrelated preferences remain independent facts.
export function preferenceSlot(text: string) {
  const match = text
    .trim()
    .match(
      /^(?:(?:actually|correction|please|remember(?: that)?)[,: ]+)*(?:i (?:now )?prefer|i (?:now )?want|use|please use|always use)\s+([^?!\n]{2,100})[.!]?$/i,
    );
  if (!match) return;
  const value = match[1].replace(/[.]+$/, "").trim();
  if (
    /^(?:very |more )?(?:short|brief|concise|compact|detailed|long|longer|thorough|in.depth|comprehensive) (?:answers|responses|replies|explanations)$/i.test(
      value,
    )
  )
    return "reply-length";
  if (
    /^(?:comparisons (?:as|in) )?(?:tables|bullet points|paragraphs|prose|lists)(?: for comparisons)?$/i.test(
      value,
    )
  )
    return /comparisons/i.test(value) ? "comparison-format" : "reply-format";
  if (
    /^(?:english|hindi|kannada|malayalam|spanish|arabic|french|german|tamil|urdu|portuguese|japanese|chinese)(?: for (?:answers|responses|replies))?$/i.test(
      value,
    )
  )
    return "language";
  if (/^(?:dark|light) mode$/i.test(value)) return "theme";
}

export function currentPreferences<
  T extends {
    content?: unknown;
    updated_at?: unknown;
    project_id?: unknown;
    is_active?: unknown;
  },
>(notes: T[]) {
  const latest = new Map<string, T>();
  for (const note of notes) {
    if (note.is_active === false) continue;
    const key = preferenceSlot(
      typeof note.content === "string" ? note.content : "",
    );
    if (!key) continue;
    const prior = latest.get(key);
    if (
      !prior ||
      (!prior.project_id && note.project_id) ||
      (Boolean(prior.project_id) === Boolean(note.project_id) &&
        String(note.updated_at ?? "") > String(prior.updated_at ?? ""))
    )
      latest.set(key, note);
  }
  return notes.filter((n) => {
    if (n.is_active === false) return false;
    const key = preferenceSlot(typeof n.content === "string" ? n.content : "");
    return !key || latest.get(key) === n;
  });
}
