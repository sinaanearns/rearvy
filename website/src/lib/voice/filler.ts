/**
 * Murmurs and acknowledgements ("mm", "hmm", "uh-huh", "okay", "yeah") are not requests, and a person who says them
 * is often talking to someone else. Maria must not answer them (it wastes tokens and interrupts), and a voice session
 * that hears nothing else should close by itself.
 */

const FILLER_WORDS = new Set([
  "mm", "mmm", "mmmm", "mhm", "mhmm", "mmhmm", "mmhm", "hm", "hmm", "hmmm", "hmmmm", "uh", "uhh", "um", "umm", "ummm",
  "er", "erm", "ah", "aah", "ahh", "oh", "ooh", "eh", "huh", "aha", "uhuh", "uhhuh", "yeah", "yea", "yep", "yup", "ok", "okay",
  "k", "kay", "right", "alright", "so", "well", "like", "and", "cool", "nice", "wow", "i", "see", "got", "it", "ha", "haha",
]);

/** True when the whole utterance is only filler sounds or acknowledgements (at most five short words). */
export function isFillerUtterance(spoken: string): boolean {
  const normalized = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[-‐‑–—]/g, "")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return true;
  const words = normalized.split(" ");
  if (words.length > 5) return false;
  return words.every((word) => FILLER_WORDS.has(word));
}
