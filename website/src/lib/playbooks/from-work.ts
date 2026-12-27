import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import { listRecentMissionCycles } from "@/lib/work/mission-cycle-store";
import type { PlaybookInput } from "./playbooks";

/**
 * Skills that grow: when a task finished well, its steps can become a playbook so the next worker (or the same one
 * next month) does it the same way. This only drafts; the owner reads the draft and Rearvy saves it with
 * teachPlaybook after they agree. Steps are the titles the plan gave each action, with secrets redacted.
 */

export type WorkedAction = { title: string; tool: string };

const BORING_TOOLS = new Set(["getCurrentDate", "searchMemories", "askUser"]);

export function draftPlaybookFromWork(missionTitle: string, actions: readonly WorkedAction[]): PlaybookInput | null {
  const steps: string[] = [];
  for (const action of actions) {
    if (BORING_TOOLS.has(action.tool)) continue;
    const title = redactSensitiveMemoryText(action.title).replace(/\s+/g, " ").trim();
    if (!title || steps.includes(title)) continue;
    steps.push(title);
  }
  if (steps.length < 2) return null;
  const title = redactSensitiveMemoryText(missionTitle).replace(/\s+/g, " ").trim().slice(0, 100);
  return {
    title: title || "A task that went well",
    whenToUse: `The same kind of job as "${title || "this task"}" comes up again.`,
    steps: steps.slice(0, 20),
    askAPersonWhen: "A step needs something that is not already in the company's knowledge or connected accounts.",
  };
}

/** The steps of this mission's latest completed run, read from the plan the run followed. */
export async function loadWorkedActions(db: Firestore, userId: string, missionId: string): Promise<{ title: string; actions: WorkedAction[] } | null> {
  const cycles = await listRecentMissionCycles(db, userId, 10, [missionId]);
  const cycle = cycles.find((candidate) => candidate.status === "completed" && candidate.plan_id);
  if (!cycle?.plan_id) return null;
  const plan = (await db.collection(COLLECTIONS.WORK_MISSION_CYCLES).doc(cycle.plan_id).get()).data();
  const raw = Array.isArray(plan?.actions) ? (plan.actions as Array<Record<string, unknown>>) : [];
  const actions = raw
    .filter((action) => typeof action.id === "string" && cycle.action_ids.includes(action.id))
    .map((action) => ({ title: String(action.title ?? ""), tool: String(action.tool_name ?? action.operation_name ?? "") }));
  const mission = (await db.collection(COLLECTIONS.WORK_MISSIONS).doc(missionId).get()).data();
  if (mission?.user_id !== userId) return null;
  return { title: String(mission?.title ?? ""), actions };
}
