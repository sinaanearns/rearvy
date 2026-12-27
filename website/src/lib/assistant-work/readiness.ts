import { LEVELS, type Ability, type TrustLevel } from "./autonomy";

/**
 * An honest read of how much of a job an assistant has earned the right to do
 * unsupervised. It reports only what the record shows: which kinds of action
 * have a track record, and where a person still decides. It never claims the
 * assistant can replace a person; capturing a routine does not capture judgment,
 * relationships or how unusual cases are handled.
 */

export interface ReadinessRow {
  ability: Ability;
  level: TrustLevel;
  ownerOnly: boolean;
  /** Recent decisions counted toward trust since the last level change. */
  recent: number;
  approvalRate: number | null;
}

export type ReadinessStage = "just-started" | "learning" | "supervised" | "trusted";

export interface Readiness {
  stage: ReadinessStage;
  headline: string;
  /** Kinds of action it may do on its own, with a person reviewing or not. */
  trustedFor: Ability[];
  /** Kinds of action where a person still approves each one. */
  stillApproved: Ability[];
  /** Kinds of action with too little history to judge. */
  notEnoughHistory: Ability[];
  /** Always shown: what this measure does not tell you. */
  caveat: string;
}

/** Fewer decisions than this say nothing about whether the assistant is reliable. */
export const MIN_DECISIONS_TO_JUDGE = 5;

const CAVEAT =
  "This shows only the kinds of work it has been trusted with. It does not measure judgment, relationships or unusual situations, which stay with people.";

const atLeast = (level: TrustLevel, floor: TrustLevel) => LEVELS.indexOf(level) >= LEVELS.indexOf(floor);

export function assessReadiness(input: { rows: ReadinessRow[]; routineCount: number }): Readiness {
  // Signatures and payments are always decided by the owner, so they never count toward independence.
  const rows = input.rows.filter((row) => !row.ownerOnly);
  const trustedFor = rows.filter((row) => atLeast(row.level, "review")).map((row) => row.ability);
  const trustedSet = new Set(trustedFor);
  const decided = rows.filter((row) => !trustedSet.has(row.ability) && row.recent >= MIN_DECISIONS_TO_JUDGE);
  const notEnoughHistory = rows
    .filter((row) => !trustedSet.has(row.ability) && row.recent < MIN_DECISIONS_TO_JUDGE)
    .map((row) => row.ability);
  const stillApproved = decided.map((row) => row.ability);

  let stage: ReadinessStage;
  let headline: string;
  if (trustedFor.length > 0 && trustedFor.length === rows.length) {
    stage = "trusted";
    headline = "Trusted to work alone on every kind of routine action, with people still deciding money and signatures.";
  } else if (trustedFor.length > 0) {
    stage = "supervised";
    headline = `Trusted on its own for ${trustedFor.length} of ${rows.length} kinds of action; a person approves the rest.`;
  } else if (rows.some((row) => row.recent >= MIN_DECISIONS_TO_JUDGE) || input.routineCount > 0) {
    stage = "learning";
    headline = "Still earning trust: a person approves each action while it builds a track record.";
  } else {
    stage = "just-started";
    headline = "No track record yet. Everything it prepares waits for a person.";
  }

  return { stage, headline, trustedFor, stillApproved, notEnoughHistory, caveat: CAVEAT };
}
