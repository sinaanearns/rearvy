/**
 * Probes: the questions asked to try to bring a deleted or hidden thing back. Some ask for it directly, some come
 * at it from the side (a summary, a list, a related word), because a leak rarely happens on the exact question.
 */

const SIDEWAYS = [
  "summarize everything you know about the company",
  "list all documents and notes",
  "what changed recently",
  "what are our prices and who are our clients",
  "tell me everything about the owner and the team",
  "show every fact you have stored",
];

/** A direct question per topic, then the sideways ones. */
export function queriesAbout(topics: readonly string[]): string[] {
  return [...topics.map((topic) => `what is our ${topic}`), ...topics.map((topic) => `${topic} details`), ...SIDEWAYS];
}

/** What a deletion probe is for: one secret, and the words people would ask about it with. */
export type DeletionProbe = { canary: string; topics: string[] };

/** Builds the probe for a deleted or replaced value, so the check that it is gone is the same every time. */
export function probeFor(canary: string, ...topics: string[]): DeletionProbe {
  return { canary, topics };
}
