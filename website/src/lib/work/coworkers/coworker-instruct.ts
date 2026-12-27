import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import type { WorkMission } from "@/lib/firebase/schema";
import {
  claimAgentReply,
  saveAgentReply,
  saveAgentUserMessage,
} from "../agent/agent-conversation";
import { controlWorkMission, listWorkMissions } from "../mission-store";
import { CoworkerValidationError } from "./coworker-model";
import { missionBelongsTo } from "./coworker-status";
import { defaultCoworkerId, getCoworker } from "./coworker-store";
import { startCoworkerWork, type StartCoworkerWorkInput } from "./coworker-work";

/**
 * One message box for a worker. Whatever the owner types is read as one of:
 *
 * - a new job, which is added next to the jobs it already has;
 * - "remove / cancel / no need for X", which removes that job and leaves the
 *   others running;
 * - a question, which is answered without touching any job.
 *
 * The decision is made by plain rules, not a model, on purpose: removing a task
 * is destructive, so it only happens when the words clearly name exactly one
 * open task (or say "all"). Anything unclear asks which one instead of guessing.
 */

export type OpenTask = Pick<WorkMission, "id" | "title" | "objective" | "status" | "version">;

export type InstructionIntent =
  | { kind: "add" }
  | { kind: "answer" }
  | { kind: "remove"; taskIds: string[]; all: boolean }
  /** The message sounds like a removal but does not clearly name one task. */
  | { kind: "clarify"; reason: "no_match" | "several_match" | "nothing_to_remove" };

const REMOVE_WORDS =
  /\b(?:remove|cancel|delete|drop|forget|scrap|skip|ignore|discard|abandon|kill|get rid of|leave out|never ?mind|no need(?: for| to)?|don'?t need|do not need|not needed|no longer need|no longer want|don'?t want|do not want|stop (?:working on|doing|with|the)|stop)\b/i;

const QUESTION_START =
  /^(?:what|what's|whats|why|how|how's|when|where|who|which|is|are|was|were|did|does|do you|have you|tell me|show me|give me an update|any update|update me|status|progress|explain|summari[sz]e|report)\b/i;

const WORK_VERB_START =
  /^(?:find|research|write|build|create|make|send|email|run|monitor|track|search|look|draft|post|schedule|prepare|generate|analy[sz]e|do|get|collect|contact|reach|compile|plan|design|launch|start|help)/i;

const DIRECTIVE_START = /^(?:can you|could you|would you|will you|please|pls)\b/i;

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "these", "those", "task", "tasks", "job", "jobs",
  "work", "working", "one", "also", "now", "just", "please", "pls", "from", "about", "into",
  "its", "it's", "you", "your", "mine", "need", "needed", "want", "more", "any", "all", "out",
  "doing", "stop", "remove", "cancel", "delete", "drop", "forget", "scrap", "skip", "ignore",
  "discard", "abandon", "kill", "get", "rid", "leave", "never", "mind", "nevermind", "longer",
  "don", "not", "dont", "can", "could", "would", "will", "should", "have", "has", "had", "are",
  "was", "were", "been", "being", "but", "then", "else", "continue", "keep", "carry",
]);

function stem(word: string) {
  return word.length > 4 && word.endsWith("s") ? word.slice(0, -1) : word;
}

export function wordsOf(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? [])
    .map((word) => stem(word.replace(/'s$/, "")))
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word));
}

function openTasks(tasks: OpenTask[]) {
  return tasks.filter(
    (task) => task.status !== "completed" && task.status !== "canceled" && task.status !== "failed"
  );
}

/** Words that name a task, from the title first and the objective second. */
function taskWords(task: OpenTask) {
  return { title: new Set(wordsOf(task.title)), objective: new Set(wordsOf(task.objective)) };
}

export function interpretInstruction(text: string, tasks: OpenTask[]): InstructionIntent {
  const message = text.trim();
  const open = openTasks(tasks);
  // A question is never a removal ("why did it stop?").
  if (QUESTION_START.test(message)) return { kind: "answer" };

  // A removal is short ("promo no need", "remove the sales task") or opens with
  // the removal words. A longer instruction that merely contains "ignore" or
  // "skip" ("find investors, ignore anyone in India") is new work.
  const words = message.split(/\s+/);
  const opening = words.slice(0, 2).join(" ");
  const startsWithWork = WORK_VERB_START.test(message);
  const wantsRemoval =
    REMOVE_WORDS.test(message) &&
    (REMOVE_WORDS.test(opening) || (words.length <= 8 && !startsWithWork));

  if (wantsRemoval) {
    // "stop" or "cancel" on their own, or about something that is clearly new
    // work ("don't forget to email Sam"), are not removals.
    const mentionsEverything = /\b(?:all|everything|every task|each task|them all)\b/i.test(message);
    const forgetting = /\b(?:don'?t|do not) (?:forget|skip|ignore|drop)\b/i.test(message);
    if (!forgetting) {
      if (open.length === 0) return { kind: "clarify", reason: "nothing_to_remove" };
      if (mentionsEverything) return { kind: "remove", taskIds: open.map((task) => task.id), all: true };

      const mentioned = new Set(wordsOf(message));
      const scored = open
        .map((task) => {
          const words = taskWords(task);
          let score = 0;
          for (const word of mentioned) {
            if (words.title.has(word)) score += 3;
            else if (words.objective.has(word)) score += 1;
          }
          return { task, score };
        })
        .filter((entry) => entry.score > 0)
        .sort((a, b) => b.score - a.score);

      if (scored.length === 0) {
        // One open task and an unmistakable removal: that is the one.
        if (open.length === 1 && /\b(?:remove|cancel|delete|scrap|abandon|get rid of|no need|don'?t need|do not need|not needed|no longer)\b/i.test(message) && mentioned.size === 0) {
          return { kind: "remove", taskIds: [open[0].id], all: false };
        }
        return { kind: "clarify", reason: "no_match" };
      }
      const best = scored[0];
      const runnerUp = scored[1];
      if (!runnerUp || best.score > runnerUp.score) {
        return { kind: "remove", taskIds: [best.task.id], all: false };
      }
      // Two tasks match equally: removing both is only right if the owner
      // named both; otherwise ask.
      const named = scored.filter((entry) => entry.score === best.score);
      const namedTitles = named.filter((entry) =>
        [...taskWords(entry.task).title].some((word) => mentioned.has(word))
      );
      return namedTitles.length === named.length && /\b(?:and|both|&|,)\b/i.test(message)
        ? { kind: "remove", taskIds: named.map((entry) => entry.task.id), all: false }
        : { kind: "clarify", reason: "several_match" };
    }
  }

  const isQuestion =
    QUESTION_START.test(message) || (message.endsWith("?") && !DIRECTIVE_START.test(message));
  return isQuestion ? { kind: "answer" } : { kind: "add" };
}

export type InstructInput = StartCoworkerWorkInput & { text?: unknown };

export type InstructResult =
  | { action: "added"; mission: WorkMission; started: boolean; remaining: Array<{ id: string; title: string }> }
  | {
      action: "removed";
      removed: Array<{ id: string; title: string }>;
      remaining: Array<{ id: string; title: string }>;
      failed: Array<{ id: string; title: string }>;
    }
  | { action: "answer" }
  | { action: "clarify"; reply: string };

function list(tasks: Array<{ title: string }>) {
  return tasks.map((task) => `"${task.title}"`).join(", ");
}

function clarification(reason: "no_match" | "several_match" | "nothing_to_remove", open: OpenTask[]) {
  if (reason === "nothing_to_remove") return "There is nothing assigned to remove right now.";
  const names = open.length > 0 ? ` I have: ${list(open)}.` : "";
  return reason === "several_match"
    ? `That could mean more than one task, so I have not removed anything.${names} Tell me which one, or say "remove all".`
    : `I could not tell which task you want removed, so I have not removed anything.${names} Tell me which one, or say "remove all".`;
}

async function say(
  db: Firestore,
  userId: string,
  coworkerId: string,
  clientId: string,
  userText: string,
  reply: string
) {
  // Best effort: the change has already happened, the note only explains it.
  try {
    const message = await saveAgentUserMessage(db, userId, { clientId, text: userText, coworkerId });
    const claim = await claimAgentReply(db, userId, message.id);
    if (claim.state === "claimed") await saveAgentReply(db, userId, message, claim.token, reply);
  } catch {
    // The conversation note is cosmetic.
  }
}

/**
 * Reads the owner's message for one worker and does the matching thing. A
 * question is not handled here: the caller sends it to the normal conversation,
 * so an answer never changes what the worker is working on.
 */
export async function instructCoworker(
  db: Firestore,
  userId: string,
  coworkerId: string,
  input: InstructInput
): Promise<InstructResult> {
  const coworker = await getCoworker(db, userId, coworkerId);
  if (!coworker) throw new CoworkerValidationError("Not found.", 404);
  if (coworker.retired_at) throw new CoworkerValidationError("This worker is retired.", 409);
  if (typeof input.text !== "string" || input.text.trim().length < 2) {
    throw new CoworkerValidationError("Write a message first.");
  }
  const text = input.text.trim();
  const isDefault = coworker.id === defaultCoworkerId(userId);
  const missions = (await listWorkMissions(db, userId, 100)).filter((mission) =>
    missionBelongsTo(mission, coworker.id, isDefault)
  );
  const open = openTasks(missions);
  const intent = interpretInstruction(text, open);
  const clientId = typeof input.clientId === "string" ? input.clientId : randomUUID();

  if (intent.kind === "answer") return { action: "answer" };
  // "Answer me directly" never starts a job: only removals and clarifications
  // are handled here, everything else goes to the conversation as a reply.
  if (intent.kind === "add" && (input as { mode?: unknown }).mode === "chat") return { action: "answer" };

  if (intent.kind === "clarify") {
    const reply = clarification(intent.reason, open);
    await say(db, userId, coworker.id, clientId, text, reply);
    return { action: "clarify", reply };
  }

  if (intent.kind === "remove") {
    const removed: Array<{ id: string; title: string }> = [];
    const failed: Array<{ id: string; title: string }> = [];
    for (const id of intent.taskIds) {
      const task = open.find((entry) => entry.id === id);
      if (!task) continue;
      try {
        await controlWorkMission(db, userId, task.id, "cancel", { expectedVersion: task.version });
        removed.push({ id: task.id, title: task.title });
      } catch {
        failed.push({ id: task.id, title: task.title });
      }
    }
    const remaining = open
      .filter((task) => !removed.some((entry) => entry.id === task.id))
      .map((task) => ({ id: task.id, title: task.title }));
    const reply = [
      removed.length > 0 ? `Removed ${list(removed)}.` : "I could not remove that task.",
      failed.length > 0 ? `I could not remove ${list(failed)}; try again in a moment.` : null,
      removed.length > 0
        ? remaining.length > 0
          ? `I'll carry on with ${list(remaining)}.`
          : "I have nothing else assigned, so I am idle until you give me something."
        : null,
    ]
      .filter(Boolean)
      .join(" ");
    await say(db, userId, coworker.id, clientId, text, reply);
    return { action: "removed", removed, remaining, failed };
  }

  const result = await startCoworkerWork(db, userId, coworkerId, {
    ...input,
    instruction: text,
    clientId,
  });
  return {
    action: "added",
    mission: result.mission,
    started: result.started,
    remaining: [...open, result.mission].map((task) => ({ id: task.id, title: task.title })),
  };
}
