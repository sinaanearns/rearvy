/**
 * Two requests that have no tool name in them and rank behind the always-loaded tools, so the model would answer in
 * prose instead of calling the tool that does the job: describing or setting up a business, and explaining how a
 * job is done here. Both load their tools before ranking, the way map requests do.
 */

const BUSINESS_NOUN = "business|company|shop|store|startup|agency|restaurant|cafe|café|clinic|brand|practice|firm|studio|roastery|bakery";

const SETUP_PATTERNS: readonly RegExp[] = [
  // "I run a small coffee roastery", "we own a bakery", "I started an agency"
  /\b(i|we)\s+(run|own|operate|started|founded|manage|have)\s+(a|an|my|our|the)\b/i,
  // "set up Rearvy for my business", "manage my company", "run my shop for me"
  new RegExp(`\\b(set\\s?up|setup|run|manage|organi[sz]e|onboard)\\b.{0,60}\\b(my|our|the)\\s+(\\w+\\s+){0,3}(${BUSINESS_NOUN})\\b`, "i"),
  // "my business is...", "our company sells..."
  new RegExp(`\\b(my|our)\\s+(\\w+\\s+){0,2}(${BUSINESS_NOUN})\\s+(is|does|sells|makes|offers|provides)\\b`, "i"),
];

const PLAYBOOK_PATTERNS: readonly RegExp[] = [
  /\b(here'?s|this is)\s+how\s+(we|i)\s+(do|handle|deal with|process)\b/i,
  /\bour\s+(process|procedure|workflow|routine)\s+(for|when)\b/i,
  /\b(when|whenever)\b.{0,80}\b(we|i)\s+(always|usually|first|normally)\b/i,
  /\bteach\s+(you|rearvy)\s+how\s+(we|i)\b/i,
];

const normalize = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

export function detectBusinessSetupIntent(text: string | null | undefined): boolean {
  const value = normalize(text);
  return value.length > 0 && SETUP_PATTERNS.some((pattern) => pattern.test(value));
}

export function detectPlaybookIntent(text: string | null | undefined): boolean {
  const value = normalize(text);
  return value.length > 0 && PLAYBOOK_PATTERNS.some((pattern) => pattern.test(value));
}
