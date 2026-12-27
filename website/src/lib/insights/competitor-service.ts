import {
  CompetitorError,
  MAX_COMPETITORS,
  MAX_READS_PER_DAY,
  SUGGEST_SYSTEM,
  SUMMARY_SYSTEM,
  SnapshotSchema,
  SuggestionSchema,
  buildSummaryPrompt,
  competitorId,
  defaultCompetitorName,
  normalizeCompetitorUrl,
  refreshWaitMs,
  type CompetitorRecord,
} from "./competitors";

export type CompetitorStore = {
  list(userId: string): Promise<CompetitorRecord[]>;
  get(userId: string, id: string): Promise<CompetitorRecord | null>;
  save(record: CompetitorRecord): Promise<void>;
  remove(userId: string, id: string): Promise<boolean>;
  /** How many site readings and searches the account started on this UTC day. */
  readsToday(userId: string, day: string): Promise<number>;
  recordRead(userId: string, day: string): Promise<void>;
};

export type CompetitorDeps = {
  store: CompetitorStore;
  /** Reads a public page as text. */
  scrape(url: string): Promise<{ ok: true; text: string } | { ok: false; error: string }>;
  /** Web search results as title, link and snippet. */
  search(query: string): Promise<Array<{ title: string; url: string; description: string }>>;
  generate(input: { system: string; prompt: string; schema: "snapshot" | "suggestion" }): Promise<unknown>;
  now: () => Date;
};

const dayOf = (now: Date) => now.toISOString().slice(0, 10);

export function createCompetitorService(deps: CompetitorDeps) {
  /** Counts one billable read, or refuses when the day's allowance is used up. */
  async function spendRead(userId: string, now: Date) {
    const day = dayOf(now);
    if ((await deps.store.readsToday(userId, day)) >= MAX_READS_PER_DAY) {
      throw new CompetitorError(`You have used today's ${MAX_READS_PER_DAY} competitor checks. They reset tomorrow.`, 429);
    }
    await deps.store.recordRead(userId, day);
  }

  return {
    list: (userId: string) => deps.store.list(userId),

    async add(input: { userId: string; url: unknown; name?: unknown }) {
      const target = normalizeCompetitorUrl(input.url);
      if (!target) throw new CompetitorError("Enter the competitor's public website address, for example acme.com.");
      const existing = await deps.store.list(input.userId);
      if (existing.length >= MAX_COMPETITORS) throw new CompetitorError(`You can follow up to ${MAX_COMPETITORS} competitors.`, 409);
      const id = competitorId(input.userId, target.domain);
      if (existing.some((competitor) => competitor.id === id)) throw new CompetitorError("You already follow that competitor.", 409);
      const name = typeof input.name === "string" && input.name.trim() ? input.name.trim().slice(0, 80) : defaultCompetitorName(target.domain);
      const record: CompetitorRecord = {
        id,
        userId: input.userId,
        name,
        url: target.url,
        domain: target.domain,
        createdAt: deps.now().toISOString(),
        snapshot: null,
        previous: null,
        lastError: null,
      };
      await deps.store.save(record);
      return record;
    },

    async remove(userId: string, id: string) {
      if (!(await deps.store.remove(userId, id))) throw new CompetitorError("Competitor not found.", 404);
    },

    /** Reads the competitor's site now and records what it says and what changed. */
    async refresh(userId: string, id: string) {
      const competitor = await deps.store.get(userId, id);
      if (!competitor) throw new CompetitorError("Competitor not found.", 404);
      const now = deps.now();
      const wait = refreshWaitMs(competitor, now);
      if (wait > 0) {
        throw new CompetitorError(`This was checked recently. You can check it again in about ${Math.ceil(wait / 3_600_000)} hours.`, 429);
      }
      await spendRead(userId, now);

      const page = await deps.scrape(competitor.url);
      if (!page.ok || page.text.trim().length < 80) {
        const lastError = page.ok ? "The page had too little text to read." : "Rearvy could not read that website right now.";
        await deps.store.save({ ...competitor, lastError });
        throw new CompetitorError(lastError, 502);
      }

      let snapshot;
      try {
        const parsed = SnapshotSchema.safeParse(
          await deps.generate({
            system: SUMMARY_SYSTEM,
            prompt: buildSummaryPrompt({ name: competitor.name, url: competitor.url, page: page.text, previous: competitor.snapshot }),
            schema: "snapshot",
          })
        );
        if (!parsed.success) throw new Error("invalid");
        snapshot = parsed.data;
      } catch {
        await deps.store.save({ ...competitor, lastError: "The summary could not be produced. Try again later." });
        throw new CompetitorError("The summary could not be produced. Try again later.", 502);
      }

      const updated: CompetitorRecord = {
        ...competitor,
        // A first reading has nothing to compare against, whatever the model said.
        snapshot: { ...snapshot, changes: competitor.snapshot ? snapshot.changes : [], checkedAt: now.toISOString() },
        previous: competitor.snapshot,
        lastError: null,
      };
      await deps.store.save(updated);
      return updated;
    },

    /** Likely competitors from a web search, never saved until the owner adds them. */
    async suggest(input: { userId: string; businessName: string; businessType: string; ownDomain: string | null }) {
      const subject = [input.businessType, input.businessName].map((part) => part.trim()).filter(Boolean).join(" ");
      if (subject.length < 3) throw new CompetitorError("Add your business name or type in your profile first, so Rearvy knows who to look for.");
      const now = deps.now();
      await spendRead(input.userId, now);

      const results = await deps.search(`${subject} competitors alternatives`);
      if (results.length === 0) return [];
      const parsed = SuggestionSchema.safeParse(
        await deps.generate({
          system: SUGGEST_SYSTEM,
          prompt: [`The business: ${subject}`, "Search results (data):", ...results.slice(0, 10).map((r) => `- ${r.title} | ${r.url} | ${r.description.slice(0, 160)}`)].join("\n"),
          schema: "suggestion",
        })
      );
      if (!parsed.success) return [];

      const known = new Set((await deps.store.list(input.userId)).map((competitor) => competitor.domain));
      if (input.ownDomain) known.add(input.ownDomain.replace(/^www\./, "").toLowerCase());
      const seen = new Set<string>();
      const suggestions: Array<{ name: string; url: string; domain: string; why: string }> = [];
      for (const item of parsed.data.competitors) {
        const target = normalizeCompetitorUrl(item.url);
        // Only sites that really were in the search results count, so the model cannot invent one.
        const inResults = target && results.some((result) => normalizeCompetitorUrl(result.url)?.domain === target.domain);
        if (!target || !inResults || known.has(target.domain) || seen.has(target.domain)) continue;
        seen.add(target.domain);
        suggestions.push({ name: item.name, url: target.url, domain: target.domain, why: item.why });
      }
      return suggestions;
    },
  };
}

export type CompetitorService = ReturnType<typeof createCompetitorService>;
