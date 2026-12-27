/**
 * "Teach me this": Maria teaches with the screen itself, the way Clicky does.
 * She looks, plans a short lesson, then walks a pointer over the real
 * interface, drawing boxes, arrows and note cards on top of it, and waits for
 * the user's clicks on the steps they should try.
 */

const TEACH_PATTERNS: RegExp[] = [
  /\b(?:teach|tutor|coach|train|school) me\b/,
  /\b(?:help me|let me|i want to|i need to|i'd like to|i would like to) learn\b/,
  /\bshow me how (?:to|do i|i can|this|it|that|you)\b/,
  /\bwalk me through\b/,
  /\bexplain (?:this|that|it|these|those)\b.*\b(?:step by step|visually|with (?:a )?(?:diagram|drawing|picture)|on (?:my|the) screen)\b/,
  /\b(?:draw|sketch|diagram) (?:it|this|that|how)\b/,
  /\bgive me a (?:lesson|tutorial)\b/,
];

export function isTeachRequest(spoken: string): boolean {
  const text = spoken
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!text || text.length > 300) return false;
  return TEACH_PATTERNS.some((pattern) => pattern.test(text));
}

const VIDEO_TAG = /\[VIDEO:([^\]\n]{2,120})\]/i;
const ANY_VIDEO_TAG = /\[VIDEO:[^\]\n]*\]?/gi;

/**
 * A lesson may end with `[VIDEO:search words]` when the software is not on
 * screen or a good tutorial would help. The tag is removed from what is spoken
 * and shown; the words become a search for the best video.
 */
export function extractVideoQuery(reply: string): { text: string; query: string | null } {
  const query = VIDEO_TAG.exec(reply)?.[1]?.replace(/\s+/g, " ").trim() ?? null;
  const text = reply.replace(ANY_VIDEO_TAG, " ").replace(/[ \t]{2,}/g, " ").replace(/ +([.,!?;:])/g, "$1").trim();
  return { text, query: query && query.length >= 2 ? query : null };
}
