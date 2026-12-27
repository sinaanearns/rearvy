import {
  MAX_PER_DAY,
  MAX_PER_REVIEW,
  MIN_REVIEW_GAP_MS,
  isQuietHour,
  localDay,
  normalizeReviewPrefs,
  reviewCalendar,
  reviewMail,
  type CalendarItem,
  type MailItem,
  type ReviewCandidate,
  type ReviewPrefs,
} from "./agent-review";

/** What is remembered per account between reviews. */
export type ReviewState = {
  prefs: ReviewPrefs;
  lastReviewAt: string | null;
  /** The local day the count below belongs to. */
  day: string | null;
  countToday: number;
};

export type ReviewStore = {
  /** Accounts that opted in, at most `limit`. */
  listEnabled(limit: number): Promise<Array<{ userId: string; state: ReviewState }>>;
  save(userId: string, state: Pick<ReviewState, "lastReviewAt" | "day" | "countToday">): Promise<void>;
};

export type ReviewSources = {
  mail(userId: string, now: Date): Promise<{ items: MailItem[]; ownerAddresses: string[] }>;
  calendar(userId: string, now: Date): Promise<CalendarItem[]>;
};

export type ReviewDeps = {
  store: ReviewStore;
  sources: ReviewSources;
  /** True when the suggestion was dismissed or snoozed against this same evidence. */
  isSuppressed(userId: string, candidate: ReviewCandidate, now: Date): Promise<boolean>;
  /** Creates the suggestion; false when this exact one already exists. */
  notify(userId: string, candidate: ReviewCandidate): Promise<boolean>;
  now: () => Date;
};

export type ReviewReport = { accountsChecked: number; suggestionsCreated: number; skipped: number; sourceErrors: number };

export function parseReviewState(raw: unknown): ReviewState {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    prefs: normalizeReviewPrefs(value),
    lastReviewAt: typeof value.last_review_at === "string" ? value.last_review_at : null,
    day: typeof value.day === "string" ? value.day : null,
    countToday: typeof value.count_today === "number" && value.count_today >= 0 ? Math.floor(value.count_today) : 0,
  };
}

export async function runAgentReviews(deps: ReviewDeps, options: { limit?: number } = {}): Promise<ReviewReport> {
  const report: ReviewReport = { accountsChecked: 0, suggestionsCreated: 0, skipped: 0, sourceErrors: 0 };

  for (const { userId, state } of await deps.store.listEnabled(options.limit ?? 50)) {
    const now = deps.now();
    const { prefs } = state;
    if (!prefs.enabled) continue;
    // Not too often, and never in the owner's quiet hours.
    if (state.lastReviewAt && now.getTime() - Date.parse(state.lastReviewAt) < MIN_REVIEW_GAP_MS) continue;
    if (isQuietHour(prefs, now)) {
      report.skipped += 1;
      continue;
    }

    const today = localDay(prefs.timezone, now);
    let count = state.day === today ? state.countToday : 0;
    report.accountsChecked += 1;

    const candidates: ReviewCandidate[] = [];
    if (prefs.apps.gmail) {
      try {
        const mail = await deps.sources.mail(userId, now);
        candidates.push(...reviewMail(mail.items, { now, ownerAddresses: mail.ownerAddresses }));
      } catch {
        report.sourceErrors += 1;
      }
    }
    if (prefs.apps.calendar) {
      try {
        candidates.push(...reviewCalendar(await deps.sources.calendar(userId, now), { now }));
      } catch {
        report.sourceErrors += 1;
      }
    }

    let created = 0;
    for (const candidate of candidates) {
      if (created >= MAX_PER_REVIEW || count >= MAX_PER_DAY) break;
      if (await deps.isSuppressed(userId, candidate, now)) continue;
      if (await deps.notify(userId, candidate)) {
        created += 1;
        count += 1;
      }
    }
    report.suggestionsCreated += created;
    await deps.store.save(userId, { lastReviewAt: now.toISOString(), day: today, countToday: count });
  }
  return report;
}
