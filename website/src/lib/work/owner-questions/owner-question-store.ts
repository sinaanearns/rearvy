import { createHash } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS, type WorkMission } from "@/lib/firebase/schema";
import { normalizeSite } from "../logins/login-vault";

/**
 * A question a worker puts to its owner without stopping.
 *
 * An approval parks a task until the owner decides. A question does not: the
 * worker asks, carries on with everything else it can do, and picks the answer
 * up on its next step. It is how a worker says "I can't get into LinkedIn, how
 * do you want me to handle it?" or "people keep saying the product has no
 * users, should I change the pitch?" while the rest of the work goes on.
 *
 * Asking is idempotent per mission and topic, so a worker that is waiting for
 * an answer cannot nag with the same question on every step.
 */

export type OwnerQuestionKind = "login" | "insight" | "decision";
export type OwnerQuestionStatus = "open" | "answered" | "dismissed";

export type OwnerQuestionOption = {
  id: string;
  label: string;
  description?: string;
  recommended?: boolean;
};

export type OwnerQuestion = {
  id: string;
  user_id: string;
  mission_id: string;
  coworker_id: string | null;
  kind: OwnerQuestionKind;
  /** The website a login question is about; null otherwise. */
  site: string | null;
  title: string;
  body: string;
  options: OwnerQuestionOption[];
  status: OwnerQuestionStatus;
  answer_id: string | null;
  dedupe_key: string;
  created_at: string;
  answered_at: string | null;
};

export class OwnerQuestionError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "OwnerQuestionError";
  }
}

export const LOGIN_OPTION_SIGN_UP = "sign_up";
export const LOGIN_OPTION_CHECK = "check_credentials";
export const LOGIN_OPTION_OTHER_WAY = "another_way";
/** Not one of the offered choices: the owner typed the login in themselves. */
export const LOGIN_OPTION_ADDED = "login_added";

/** The three ways out of a login wall, in the order the owner wants to see them. */
export function loginQuestionOptions(site: string): OwnerQuestionOption[] {
  return [
    {
      id: LOGIN_OPTION_SIGN_UP,
      label: "Sign up for me",
      description: `Create a new ${site} account for this work.`,
      recommended: true,
    },
    {
      id: LOGIN_OPTION_CHECK,
      label: "Check my credentials",
      description: `Look through my saved memories and messages for my ${site} login.`,
    },
    {
      id: LOGIN_OPTION_OTHER_WAY,
      label: "Try another way",
      description: `Get it done without signing in to ${site}.`,
    },
  ];
}

export const INSIGHT_OPTION_UPDATE = "update_work";
export const INSIGHT_OPTION_KEEP = "keep_going";

export function insightQuestionOptions(): OwnerQuestionOption[] {
  return [
    {
      id: INSIGHT_OPTION_UPDATE,
      label: "Yes, update the work",
      description: "Change the approach to use this, and keep going.",
      recommended: true,
    },
    {
      id: INSIGHT_OPTION_KEEP,
      label: "No, keep going as is",
      description: "Carry on exactly as before.",
    },
  ];
}

const MAX_TITLE = 160;
const MAX_BODY = 1_500;
const MAX_OPTIONS = 4;
const MAX_OPEN_PER_MISSION = 5;

function clean(value: unknown, max: number) {
  return typeof value === "string"
    ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function iso(value?: string) {
  const date = value ? new Date(value) : new Date();
  if (!Number.isFinite(date.getTime())) throw new RangeError("Question timestamp is invalid.");
  return date.toISOString();
}

function normalizeOptions(value: unknown): OwnerQuestionOption[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const options: OwnerQuestionOption[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = clean(record.id, 60);
    const label = clean(record.label, 80);
    if (!id || !label || seen.has(id) || !/^[a-z0-9_-]+$/i.test(id)) continue;
    seen.add(id);
    const description = clean(record.description, 240);
    options.push({
      id,
      label,
      ...(description ? { description } : {}),
      ...(record.recommended === true ? { recommended: true } : {}),
    });
    if (options.length >= MAX_OPTIONS) break;
  }
  return options;
}

function fromDocument(id: string, userId: string, data: Record<string, unknown> | undefined): OwnerQuestion | null {
  if (
    !data ||
    data.user_id !== userId ||
    typeof data.mission_id !== "string" ||
    typeof data.title !== "string" ||
    typeof data.created_at !== "string" ||
    (data.kind !== "login" && data.kind !== "insight" && data.kind !== "decision")
  ) {
    return null;
  }
  return {
    id,
    user_id: userId,
    mission_id: data.mission_id,
    coworker_id: typeof data.coworker_id === "string" ? data.coworker_id : null,
    kind: data.kind,
    site: typeof data.site === "string" ? data.site : null,
    title: data.title,
    body: typeof data.body === "string" ? data.body : "",
    options: normalizeOptions(data.options),
    status: data.status === "answered" || data.status === "dismissed" ? data.status : "open",
    answer_id: typeof data.answer_id === "string" ? data.answer_id : null,
    dedupe_key: typeof data.dedupe_key === "string" ? data.dedupe_key : id,
    created_at: data.created_at,
    answered_at: typeof data.answered_at === "string" ? data.answered_at : null,
  };
}

function questionId(missionId: string, dedupeKey: string) {
  return `question_${createHash("sha256").update(missionId).update("\0").update(dedupeKey).digest("hex").slice(0, 40)}`;
}

export type AskOwnerInput = {
  kind: OwnerQuestionKind;
  site?: string | null;
  title?: string;
  body?: string;
  options?: unknown;
  /** Distinguishes two different questions of the same kind in one mission. */
  topic?: string;
  now?: string;
};

/**
 * Puts a question to the owner. A second ask about the same thing returns the
 * first (open or already answered) instead of creating another.
 */
export async function askOwnerQuestion(
  db: Firestore,
  mission: Pick<WorkMission, "id" | "user_id" | "coworker_id">,
  input: AskOwnerInput
): Promise<{ question: OwnerQuestion; created: boolean }> {
  const site = input.kind === "login" ? normalizeSite(input.site) : null;
  const title =
    clean(input.title, MAX_TITLE) ||
    (input.kind === "login" && site ? `I can't get into ${site}` : "");
  if (!title) throw new OwnerQuestionError("A question needs a title.");
  const body = clean(input.body, MAX_BODY);
  const options =
    input.kind === "login" && site
      ? loginQuestionOptions(site)
      : input.kind === "insight" && !input.options
        ? insightQuestionOptions()
        : normalizeOptions(input.options);
  if (options.length < 2) throw new OwnerQuestionError("A question needs at least two options.");

  const dedupeKey = `${input.kind}:${site ?? clean(input.topic ?? title, 120).toLowerCase()}`;
  const id = questionId(mission.id, dedupeKey);
  const reference = db.collection(COLLECTIONS.WORK_OWNER_QUESTIONS).doc(id);
  const existing = fromDocument(id, mission.user_id, (await reference.get()).data());
  if (existing) return { question: existing, created: false };

  const open = await db
    .collection(COLLECTIONS.WORK_OWNER_QUESTIONS)
    .where("user_id", "==", mission.user_id)
    .where("mission_id", "==", mission.id)
    .where("status", "==", "open")
    .limit(MAX_OPEN_PER_MISSION + 1)
    .get();
  if (open.size >= MAX_OPEN_PER_MISSION) {
    throw new OwnerQuestionError(
      "You already have several unanswered questions on this task. Keep working on the rest until they are answered.",
      429
    );
  }

  const question: OwnerQuestion = {
    id,
    user_id: mission.user_id,
    mission_id: mission.id,
    coworker_id: mission.coworker_id ?? null,
    kind: input.kind,
    site,
    title,
    body,
    options,
    status: "open",
    answer_id: null,
    dedupe_key: dedupeKey,
    created_at: iso(input.now),
    answered_at: null,
  };
  const { id: _id, ...stored } = question;
  await reference.set(stored);
  return { question, created: true };
}

export async function listOwnerQuestions(
  db: Firestore,
  userId: string,
  options: { coworkerId?: string | null; missionId?: string; status?: OwnerQuestionStatus; limit?: number } = {}
): Promise<OwnerQuestion[]> {
  let query = db.collection(COLLECTIONS.WORK_OWNER_QUESTIONS).where("user_id", "==", userId);
  if (options.status) query = query.where("status", "==", options.status);
  if (options.missionId) query = query.where("mission_id", "==", options.missionId);
  const snapshot = await query.limit(Math.min(Math.max(options.limit ?? 50, 1), 100)).get();
  return snapshot.docs
    .flatMap((entry) => {
      const question = fromDocument(entry.id, userId, entry.data());
      return question ? [question] : [];
    })
    .filter((question) =>
      options.coworkerId === undefined ? true : question.coworker_id === options.coworkerId
    )
    .sort((left, right) => right.created_at.localeCompare(left.created_at));
}

/** Records the owner's choice. Answering twice is refused, so a click cannot be replayed. */
export async function answerOwnerQuestion(
  db: Firestore,
  userId: string,
  id: string,
  input: { optionId?: unknown; dismiss?: boolean; now?: string }
): Promise<OwnerQuestion> {
  const reference = db.collection(COLLECTIONS.WORK_OWNER_QUESTIONS).doc(id);
  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const question = fromDocument(snapshot.id, userId, snapshot.data());
    if (!question) throw new OwnerQuestionError("Question not found.", 404);
    if (question.status !== "open") {
      throw new OwnerQuestionError("That question has already been answered.", 409);
    }
    const now = iso(input.now);
    if (input.dismiss === true) {
      const dismissed = { ...question, status: "dismissed" as const, answered_at: now };
      const { id: _id, ...stored } = dismissed;
      transaction.set(reference, stored);
      return dismissed;
    }
    const optionId = typeof input.optionId === "string" ? input.optionId : "";
    const addedLogin = question.kind === "login" && optionId === LOGIN_OPTION_ADDED;
    if (!addedLogin && !question.options.some((option) => option.id === optionId)) {
      throw new OwnerQuestionError("That is not one of the choices.");
    }
    const answered = { ...question, status: "answered" as const, answer_id: optionId, answered_at: now };
    const { id: _id, ...stored } = answered;
    transaction.set(reference, stored);
    return answered;
  });
}

/** The label of the option an answered question was answered with. */
export function answerLabel(question: OwnerQuestion) {
  if (question.answer_id === LOGIN_OPTION_ADDED) return "I added the login";
  return question.options.find((option) => option.id === question.answer_id)?.label ?? null;
}

/**
 * Whether the owner told this task it may search their saved memories and
 * messages for a login to `site`. Choosing "Check my credentials" is the only
 * thing that grants it, and it is specific to the site and the task.
 */
export async function hasLoginSearchConsent(
  db: Firestore,
  mission: Pick<WorkMission, "id" | "user_id">,
  siteInput: unknown
) {
  const site = normalizeSite(siteInput);
  const id = questionId(mission.id, `login:${site}`);
  const snapshot = await db.collection(COLLECTIONS.WORK_OWNER_QUESTIONS).doc(id).get();
  const question = fromDocument(id, mission.user_id, snapshot.data());
  return question?.status === "answered" && question.answer_id === LOGIN_OPTION_CHECK;
}
