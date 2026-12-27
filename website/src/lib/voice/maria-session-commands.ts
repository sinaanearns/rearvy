/** Recognize end commands only inside a voice conversation the user started. */
export function isMariaGoodbyePhrase(text: string): boolean {
  const normalized = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return /\b(?:bye|good ?bye|stop|close|end|cancel)\s+maria\b|\bmaria\s+(?:stop|close|end|cancel)\b/.test(normalized);
}
