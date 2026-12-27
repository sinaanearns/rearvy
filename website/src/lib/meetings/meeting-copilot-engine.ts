import { MAX_COPILOT_TURNS, wordCount, type CopilotCard } from "./meeting-copilot";
import type { MeetingTurn } from "./meeting-model";

export type CopilotEngineOptions = {
  /** Asks the server whether anything is worth showing for these turns. */
  fetchCards: (turns: MeetingTurn[], alreadyShown: string[]) => Promise<CopilotCard[]>;
  onCards: (cards: CopilotCard[]) => void;
  /** Quiet time after the transcript changes before a check runs. */
  settleMs?: number;
  /** The fewest milliseconds between two model checks (bounds cost). */
  minIntervalMs?: number;
  /** A last turn with fewer words than this is not checked. */
  minWords?: number;
  now?: () => number;
};

/**
 * Decides when the copilot looks at the conversation. The transcript changes
 * many times a second, so a check runs only once the speaker pauses, only for
 * new words, and never more often than the interval. A failed or empty check is
 * simply skipped; the copilot must never get in the way of the call.
 */
export class MeetingCopilotEngine {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: MeetingTurn[] = [];
  private checkedSignature = "";
  private lastRunAt = 0;
  private running = false;
  private stopped = false;
  private readonly shown: string[] = [];
  private readonly settleMs: number;
  private readonly minIntervalMs: number;
  private readonly minWords: number;
  private readonly now: () => number;

  constructor(private readonly options: CopilotEngineOptions) {
    this.settleMs = options.settleMs ?? 1_600;
    this.minIntervalMs = options.minIntervalMs ?? 7_000;
    this.minWords = options.minWords ?? 4;
    this.now = options.now ?? Date.now;
  }

  private signature(turns: readonly MeetingTurn[]) {
    const last = turns[turns.length - 1];
    return last ? `${last.order}:${last.text.length}` : "";
  }

  /** Called with the whole transcript every time it changes. */
  push(turns: MeetingTurn[]) {
    if (this.stopped) return;
    this.latest = turns;
    this.schedule(this.settleMs);
  }

  private schedule(delay: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  private async run() {
    this.timer = null;
    if (this.stopped) return;
    const turns = this.latest.slice(-MAX_COPILOT_TURNS);
    const last = turns[turns.length - 1];
    const signature = this.signature(turns);
    if (!last || signature === this.checkedSignature || wordCount(last.text) < this.minWords) return;

    const wait = this.lastRunAt + this.minIntervalMs - this.now();
    if (this.running || wait > 0) {
      this.schedule(Math.max(wait, 500));
      return;
    }

    this.running = true;
    this.lastRunAt = this.now();
    this.checkedSignature = signature;
    try {
      const cards = await this.options.fetchCards(turns, this.shown.slice(-8));
      if (this.stopped) return;
      const fresh = cards.filter((card) => !this.shown.includes(card.title.toLowerCase()));
      if (fresh.length > 0) {
        for (const card of fresh) this.shown.push(card.title.toLowerCase());
        this.options.onCards(fresh);
      }
    } catch {
      // Skip this moment; the next pause checks again.
    } finally {
      this.running = false;
      // Words that arrived during the check still deserve one.
      if (!this.stopped && this.signature(this.latest) !== this.checkedSignature) this.schedule(this.settleMs);
    }
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
