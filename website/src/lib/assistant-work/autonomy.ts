/**
 * How much an assistant is trusted to do on its own, for each kind of action.
 *
 * Trust is earned per kind of action ("ability"), not per assistant: it may be
 * allowed to make follow-up calls on its own and still need a person's OK for
 * anything involving money. It rises with a track record of approved work, falls
 * quickly after mistakes, and never exceeds a ceiling that depends on the kind
 * of action. Signing documents and making payments are capped at "suggest"
 * forever: the assistant can prepare them, a person always decides.
 */

export const LEVELS = ["shadow", "suggest", "review", "autonomous"] as const;
export type TrustLevel = (typeof LEVELS)[number];

export const LEVEL_DESCRIPTION: Record<TrustLevel, string> = {
  shadow: "Only suggests; a person does the work and says whether the suggestion was right.",
  suggest: "Prepares the work and waits for a person's approval before doing it.",
  review: "Does the work, then a person can review it and flag a mistake.",
  autonomous: "Does the work on its own; everything is in the activity trail.",
};

export const ABILITIES = ["place_call", "send_text", "take_note", "prepare_signature", "prepare_payment"] as const;
export type Ability = (typeof ABILITIES)[number];

/** The most trust an ability can ever reach. */
export const CEILING: Record<Ability, TrustLevel> = {
  place_call: "autonomous",
  send_text: "autonomous",
  take_note: "autonomous",
  // Money and signatures: the assistant prepares them, a person always decides.
  prepare_signature: "suggest",
  prepare_payment: "suggest",
};

/** Abilities whose approval must come from the business owner, never from the assistant's own user. */
export const OWNER_ONLY: ReadonlySet<Ability> = new Set<Ability>(["prepare_signature", "prepare_payment"]);

/** What a person decided about one piece of the assistant's work. */
export type Outcome = "approved" | "approved-edited" | "rejected" | "flagged";

export interface AbilityRecord {
  level: TrustLevel;
  /** Recent outcomes, newest last, capped at WINDOW. */
  history: Outcome[];
  /** Set when the owner has agreed to a promotion that needs their sign-off. */
  ownerApprovedLevel: TrustLevel;
  updatedAt: string;
}

export type AutonomyState = Partial<Record<Ability, AbilityRecord>>;

export const WINDOW = 20;

export function startingRecord(now: Date): AbilityRecord {
  return { level: "suggest", history: [], ownerApprovedLevel: "review", updatedAt: now.toISOString() };
}

const rank = (level: TrustLevel) => LEVELS.indexOf(level);
const lower = (a: TrustLevel, b: TrustLevel): TrustLevel => (rank(a) <= rank(b) ? a : b);

/** Share of outcomes that were accepted as they were. */
function cleanRate(history: Outcome[]): number {
  if (history.length === 0) return 0;
  return history.filter((outcome) => outcome === "approved").length / history.length;
}

export interface PromotionDecision {
  /** The level it should be at now, given the record. */
  level: TrustLevel;
  /** Why it moved, or null if it did not. */
  change: { from: TrustLevel; to: TrustLevel; reason: string } | null;
  /** A promotion the record qualifies for but that waits for the owner's sign-off. */
  pendingOwnerApproval: TrustLevel | null;
}

/**
 * Applies the promotion and demotion rules after a new outcome.
 *  - Mistakes cost trust at once: a flagged result drops one level; three
 *    rejections in the last ten drop it to "suggest".
 *  - Trust is earned slowly: suggest to review needs 15 clean approvals out of
 *    the last 15; review to autonomous needs 20 out of 20 and the owner's yes.
 *  - Never above the ceiling for that kind of action.
 */
export function reassess(ability: Ability, record: AbilityRecord): PromotionDecision {
  const ceiling = CEILING[ability];
  const history = record.history.slice(-WINDOW);
  const last10 = history.slice(-10);
  const level = lower(record.level, ceiling);

  // Demotion first: it always wins over a promotion.
  if (history[history.length - 1] === "flagged" && rank(level) > 0) {
    const to = LEVELS[rank(level) - 1];
    return { level: to, change: { from: level, to, reason: "A mistake was flagged." }, pendingOwnerApproval: null };
  }
  if (last10.filter((outcome) => outcome === "rejected").length >= 3 && rank(level) > rank("suggest")) {
    return { level: "suggest", change: { from: level, to: "suggest", reason: "Three of the last ten were rejected." }, pendingOwnerApproval: null };
  }

  if (level === "shadow" && history.length >= 10 && cleanRate(history.slice(-10)) >= 0.85) {
    return { level: "suggest", change: { from: "shadow", to: "suggest", reason: "Its suggestions were right 85% of the time over 10 tries." }, pendingOwnerApproval: null };
  }
  if (level === "suggest" && rank(ceiling) >= rank("review") && history.length >= 15 && history.slice(-15).every((outcome) => outcome === "approved")) {
    return { level: "review", change: { from: "suggest", to: "review", reason: "15 approvals in a row, none changed." }, pendingOwnerApproval: null };
  }
  if (level === "review" && rank(ceiling) >= rank("autonomous") && history.length >= WINDOW && history.every((outcome) => outcome === "approved")) {
    // Acting entirely alone needs the owner's explicit yes, per kind of action.
    if (rank(record.ownerApprovedLevel) >= rank("autonomous")) {
      return { level: "autonomous", change: { from: "review", to: "autonomous", reason: "20 reviewed actions in a row with no mistakes, and the owner agreed." }, pendingOwnerApproval: null };
    }
    return { level, change: null, pendingOwnerApproval: "autonomous" };
  }
  return { level, change: null, pendingOwnerApproval: null };
}

/** Records an outcome and re-evaluates the level. */
export function recordOutcome(
  state: AutonomyState,
  ability: Ability,
  outcome: Outcome,
  now: Date
): { state: AutonomyState; decision: PromotionDecision } {
  const current = state[ability] ?? startingRecord(now);
  const withOutcome: AbilityRecord = { ...current, history: [...current.history, outcome].slice(-WINDOW), updatedAt: now.toISOString() };
  const decision = reassess(ability, withOutcome);
  const next: AbilityRecord = {
    ...withOutcome,
    level: decision.level,
    // A drop clears the owner's earlier agreement, so climbing back needs it again.
    ownerApprovedLevel: decision.change && rank(decision.change.to) < rank(decision.change.from) ? "review" : withOutcome.ownerApprovedLevel,
    // After a level change the record starts fresh, so the new level is earned on its own results.
    history: decision.change ? [] : withOutcome.history,
  };
  return { state: { ...state, [ability]: next }, decision };
}

/** The owner agrees that an ability may act entirely alone once it has earned it. */
export function ownerAllowsAutonomy(state: AutonomyState, ability: Ability, now: Date): AutonomyState {
  if (rank(CEILING[ability]) < rank("autonomous")) return state;
  const current = state[ability] ?? startingRecord(now);
  return { ...state, [ability]: { ...current, ownerApprovedLevel: "autonomous", updatedAt: now.toISOString() } };
}

/** The owner caps an ability lower than it has earned, at once (for example to pause a worrying one). */
export function ownerSetsLevel(state: AutonomyState, ability: Ability, level: TrustLevel, now: Date): AutonomyState {
  const current = state[ability] ?? startingRecord(now);
  return {
    ...state,
    [ability]: { ...current, level: lower(level, CEILING[ability]), history: [], ownerApprovedLevel: lower(level, "review"), updatedAt: now.toISOString() },
  };
}

export function levelOf(state: AutonomyState, ability: Ability): TrustLevel {
  return lower(state[ability]?.level ?? "suggest", CEILING[ability]);
}

/** What happens to a proposed piece of work at this trust level. */
export type Handling =
  | { kind: "suggest-only"; approver: "none" }
  | { kind: "needs-approval"; approver: "user" | "owner" }
  | { kind: "execute-then-review" }
  | { kind: "execute" };

export function handlingFor(ability: Ability, level: TrustLevel): Handling {
  // Whatever the level, owner-only abilities are only ever prepared for the owner to decide.
  if (OWNER_ONLY.has(ability)) return { kind: "needs-approval", approver: "owner" };
  switch (level) {
    case "shadow":
      return { kind: "suggest-only", approver: "none" };
    case "suggest":
      return { kind: "needs-approval", approver: "user" };
    case "review":
      return { kind: "execute-then-review" };
    case "autonomous":
      return { kind: "execute" };
  }
}

/**
 * How confident the assistant counts as for a phone call at this level. This
 * feeds the call compliance gate: below 0.7 a call waits for the owner.
 */
export function callConfidence(level: TrustLevel): number {
  return { shadow: 0, suggest: 0.5, review: 0.75, autonomous: 0.9 }[level];
}

/** A simple read of how likely a person is to approve this kind of work, from recent decisions (never a substitute for asking). */
export function predictedApproval(state: AutonomyState, ability: Ability): number | null {
  const history = state[ability]?.history ?? [];
  if (history.length < 5) return null;
  const accepted = history.filter((outcome) => outcome === "approved" || outcome === "approved-edited").length;
  return Math.round((accepted / history.length) * 100) / 100;
}
