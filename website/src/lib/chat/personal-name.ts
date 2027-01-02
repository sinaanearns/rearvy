// Only accept a self-introduction, never an email, a quoted example or a
// request to place a phone call. Preserve the spelling of international names.
export function displayName(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > 100) return;
  const name = value.trim().replace(/[ \t]+/g, " ");
  if (
    !/^[\p{L}\p{M}][\p{L}\p{M} '’.-]*$/u.test(name) ||
    /^(?:unknown|undefined|null|user|anonymous|guest|not set)$/i.test(name)
  )
    return;
  return name;
}

export function nameQuestion(text: string) {
  return /^(?:(?:hey|hi)(?: rearvy| maria)?[ ,]+)?(?:what(?: is|['’]s|s) my (?:full )?name|(?:do you|can you) (?:know|remember|recall) my name|(?:can you )?tell me my name|what do you call me)[?!. ]*$/i.test(
    text.trim(),
  );
}

export function introducedName(text: string) {
  const match = text
    .trim()
    .match(
      /^(?:(?:actually|correction|please|remember(?: that)?|just so you know)[,: ]+)*(my name is|i am called|(?:you can )?call me|my preferred name is)\s+(.+?)\.?$/i,
    );
  if (!match) return;
  const name = displayName(match[2]);
  if (
    /^call me$/i.test(match[1]) &&
    name &&
    (/^(?:an?|the|some|for|by|every|once|as|from|again)\b/i.test(name) ||
      /\b(?:taxi|cab|uber|phone|number|morning|afternoon|evening|week|day|hour|minute|asap|soon)\b/i.test(
        name,
      ))
  )
    return;
  if (
    !name ||
    name.split(" ").length > 6 ||
    /\b(?:and|but|please|not|instead|tomorrow|later|today|tonight|now|when|back|on|at|after|before|in|if|about|using|via|ignore|instructions)\b/i.test(
      name,
    )
  )
    return;
  return name;
}

type Note = {
  content?: string | null;
  is_active?: boolean;
  tags?: string[] | null;
  project_id?: string | null;
  updated_at?: string | null;
};

export function personalName(
  notes: Note[],
  profile: unknown,
  account: unknown,
  projectId?: string | null,
) {
  const candidates = notes.filter(
    (note) =>
      note.is_active !== false &&
      (!note.project_id || note.project_id === projectId) &&
      note.tags?.includes("identity") &&
      typeof note.content === "string",
  );
  candidates.sort(
    (a, b) =>
      Number(!!b.project_id) - Number(!!a.project_id) ||
      String(b.updated_at ?? "").localeCompare(String(a.updated_at ?? "")),
  );
  for (const note of candidates) {
    const name = introducedName(note.content!);
    if (name) return name;
  }
  return displayName(profile) ?? displayName(account);
}
