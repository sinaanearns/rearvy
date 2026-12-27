import { createHash, randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";

/**
 * What people said back to a worker, kept as lessons.
 *
 * A worker that pitches investors or customers learns from the replies: "great
 * product, but no users yet" is a reason to change the pitch, not noise. Each
 * reply is recorded with the lesson the worker took from it. The planner reads
 * the tally on every step, and when several replies agree the worker reports it
 * to the owner and asks whether to update the work, while carrying on.
 *
 * A lesson is only ever what a real reply said: the worker records the quote
 * and its reading of it, and the tally counts replies, not model opinion.
 */

export type FeedbackSentiment = "positive" | "negative" | "mixed" | "neutral";

export type FeedbackEntry = {
  id: string;
  user_id: string;
  mission_id: string;
  coworker_id: string | null;
  about: string;
  sentiment: FeedbackSentiment;
  quote: string;
  lesson: string;
  created_at: string;
};

export type FeedbackInsight = { lesson: string; count: number };

/** Replies that must make the same point before the owner is asked about it. */
export const INSIGHT_THRESHOLD = 3;

const SENTIMENTS: readonly FeedbackSentiment[] = ["positive", "negative", "mixed", "neutral"];

function clean(value: unknown, max: number) {
  return typeof value === "string"
    ? redactSensitiveMemoryText(value).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

/** The same point worded two ways should count once. */
export function lessonKey(lesson: string) {
  return lesson
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !["the", "and", "but", "they", "that", "has", "have", "with", "for", "are", "was", "not"].includes(word))
    .sort()
    .join(" ");
}

export async function recordFeedback(
  db: Firestore,
  mission: Pick<WorkMission, "id" | "user_id" | "coworker_id">,
  input: { about: unknown; sentiment: unknown; quote: unknown; lesson: unknown; now?: string }
): Promise<{ entry: FeedbackEntry; insight: FeedbackInsight | null }> {
  const sentiment = SENTIMENTS.find((value) => value === input.sentiment) ?? "neutral";
  const lesson = clean(input.lesson, 240);
  const quote = clean(input.quote, 500);
  if (!lesson) throw new Error("A lesson is required.");
  const now = input.now ? new Date(input.now) : new Date();
  if (!Number.isFinite(now.getTime())) throw new RangeError("Feedback timestamp is invalid.");
  const entry: FeedbackEntry = {
    id: `feedback_${createHash("sha256").update(mission.id).update(randomUUID()).digest("hex").slice(0, 32)}`,
    user_id: mission.user_id,
    mission_id: mission.id,
    coworker_id: mission.coworker_id ?? null,
    about: clean(input.about, 160),
    sentiment,
    quote,
    lesson,
    created_at: now.toISOString(),
  };
  const { id: _id, ...stored } = entry;
  await db.collection(COLLECTIONS.WORK_FEEDBACK).doc(entry.id).set(stored);
  const insights = summarizeFeedback(await listFeedback(db, mission));
  const key = lessonKey(lesson);
  const insight = insights.find((candidate) => lessonKey(candidate.lesson) === key && candidate.count >= INSIGHT_THRESHOLD) ?? null;
  return { entry, insight };
}

export async function listFeedback(
  db: Firestore,
  mission: Pick<WorkMission, "id" | "user_id">,
  limit = 200
): Promise<FeedbackEntry[]> {
  const snapshot = await db
    .collection(COLLECTIONS.WORK_FEEDBACK)
    .where("user_id", "==", mission.user_id)
    .where("mission_id", "==", mission.id)
    .limit(limit)
    .get();
  return snapshot.docs
    .flatMap((document) => {
      const data = document.data() as Record<string, unknown>;
      if (data.user_id !== mission.user_id || typeof data.lesson !== "string" || typeof data.created_at !== "string") return [];
      return [
        {
          id: document.id,
          user_id: mission.user_id,
          mission_id: mission.id,
          coworker_id: typeof data.coworker_id === "string" ? data.coworker_id : null,
          about: typeof data.about === "string" ? data.about : "",
          sentiment: SENTIMENTS.find((value) => value === data.sentiment) ?? "neutral",
          quote: typeof data.quote === "string" ? data.quote : "",
          lesson: data.lesson,
          created_at: data.created_at,
        } satisfies FeedbackEntry,
      ];
    })
    .sort((left, right) => right.created_at.localeCompare(left.created_at));
}

/** The points replies keep making, most repeated first. */
export function summarizeFeedback(entries: readonly FeedbackEntry[]): FeedbackInsight[] {
  const groups = new Map<string, FeedbackInsight>();
  for (const entry of entries) {
    const key = lessonKey(entry.lesson);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.count += 1;
    else groups.set(key, { lesson: entry.lesson, count: 1 });
  }
  return [...groups.values()].sort((left, right) => right.count - left.count);
}
