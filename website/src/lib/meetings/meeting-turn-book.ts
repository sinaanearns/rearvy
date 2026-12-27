import type { MeetingTurn } from "./meeting-model";

/**
 * Builds the transcript from AssemblyAI streaming messages.
 *
 * A turn is sent several times while someone speaks (partials) and once more
 * when it ends. They share a `turn_order`, so the latest message for an order
 * simply replaces the earlier one. A new session (after a reconnect) restarts
 * its orders at 0 and its clock at 0, so each session is given an order and
 * time offset to keep one continuous transcript.
 */
export class MeetingTurnBook {
  private readonly turnsByOrder = new Map<number, MeetingTurn>();
  private orderBase = 0;
  private timeBase = 0;
  private highestOrder = -1;

  /** Starts a new streaming session. `elapsedMs` is how long the recording has run. */
  beginSession(elapsedMs: number) {
    this.orderBase = this.highestOrder + 1;
    this.timeBase = Math.max(0, Math.floor(elapsedMs));
  }

  private speakerName(label: unknown) {
    return typeof label === "string" && label.trim() ? `Speaker ${label.trim().slice(0, 4)}` : "Speaker";
  }

  /** Applies one parsed server message. Returns true when the transcript changed. */
  apply(message: unknown): boolean {
    if (!message || typeof message !== "object") return false;
    const record = message as Record<string, unknown>;

    if (record.type === "Turn") {
      const turnOrder = record.turn_order;
      const transcript = typeof record.transcript === "string" ? record.transcript.trim() : "";
      if (typeof turnOrder !== "number" || !Number.isInteger(turnOrder) || turnOrder < 0 || !transcript) {
        return false;
      }
      const order = this.orderBase + turnOrder;
      const words = Array.isArray(record.words) ? record.words : [];
      const first = words[0] as { start?: unknown } | undefined;
      const existing = this.turnsByOrder.get(order);
      const startMs =
        typeof first?.start === "number" && Number.isFinite(first.start)
          ? this.timeBase + Math.floor(first.start)
          : existing?.startMs ?? this.timeBase;
      this.turnsByOrder.set(order, {
        order,
        speaker: record.speaker_label !== undefined ? this.speakerName(record.speaker_label) : existing?.speaker ?? "Speaker",
        text: transcript,
        startMs,
      });
      this.highestOrder = Math.max(this.highestOrder, order);
      return true;
    }

    if (record.type === "SpeakerRevision" && Array.isArray(record.revisions)) {
      let changed = false;
      for (const revision of record.revisions) {
        const entry = revision as { turn_order?: unknown; speaker_label?: unknown };
        if (typeof entry.turn_order !== "number") continue;
        const turn = this.turnsByOrder.get(this.orderBase + entry.turn_order);
        if (!turn) continue;
        const speaker = this.speakerName(entry.speaker_label);
        if (speaker !== turn.speaker) {
          this.turnsByOrder.set(turn.order, { ...turn, speaker });
          changed = true;
        }
      }
      return changed;
    }

    return false;
  }

  turns(): MeetingTurn[] {
    return [...this.turnsByOrder.values()].sort((left, right) => left.order - right.order);
  }

  get size() {
    return this.turnsByOrder.size;
  }
}

/** Converts Web Audio float samples (-1..1) to 16-bit little-endian PCM. */
export function floatToPcm16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, input[index]));
    output[index] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
  }
  return output;
}
