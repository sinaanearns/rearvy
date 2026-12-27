import type { Firestore } from "firebase-admin/firestore";
import type { CoworkerGroup } from "./coworker-ecosystem";
import type { Coworker } from "./coworker-model";
import { getCoworkerEcosystem } from "./coworker-ecosystem-store";

export type SlaveAssignmentProposal = {
  type: "slave-assignment"; instruction: string; coworkers: Coworker[]; groups: CoworkerGroup[];
};
/** Recognize delegated projects, while leaving questions and ordinary conversation alone. */
export function shouldOfferSlaveAssignment(text: string) {
  const normalized = text.trim();
  if (normalized.length < 12 || /^(?:how|what|why|explain|describe|compare|tell me|can i|could i|is|are|do|does)\b/i.test(normalized)) return false;
  if (/\b(?:example|hypothetical|imagine|suppose)\b/i.test(normalized)) return false;
  const project = /\b(?:build|develop|create|make|set\s*up|launch)\b[\s\S]{0,160}\b(?:platform|website|web\s*site|application|app|store|shop|business|system|project)\b/i;
  const explicit = /\b(?:assign|delegate|hand\s*off)\b[\s\S]{0,200}\b(?:slaves?|employees?|workers?|team|group)\b/i;
  // Ongoing business goals that employees are good at: "find me clients", "start
  // promoting my products". A short request is enough when it names both an
  // action and what it is for.
  const goal = /\b(?:find|get|win|land|attract|generate|promot\w*|market\w*|advertis\w*|grow|sell\w*|prospect\w*|outreach|monitor\w*|research|handle|manage|run|look\s*for)\b[\s\S]{0,80}\b(?:clients?|customers?|leads?|investors?|buyers?|sales|products?|services?|audience|followers|brand|business|campaigns?|marketing|content|competitors?|partners?)\b/i;
  return project.test(normalized) || explicit.test(normalized) || goal.test(normalized);
}

const OFFER_INSTRUCTION =
  "The owner just asked for ongoing business work (such as finding clients or promoting products). Do not start doing it yourself in this reply. Ask them one short question with askUser, offering the choices “Yes, let your employees do it” and “No, you do it”: should you let their employees do this in the background, naming the best-suited employee if you can tell. If they say yes, call assignToSlaves with their request (ownerSaidYes only after they actually said yes) and tell them where to watch it. If they say no, carry on yourself as usual.";

/** Extra system text for a chat turn: when to offer the employees, and what they currently are. */
export async function buildSlaveChatAddition(db: Firestore, userId: string, text: string) {
  const parts: string[] = [];
  if (shouldOfferSlaveAssignment(text)) parts.push(OFFER_INSTRUCTION);
  const workspace = await buildSlaveWorkspaceContext(db, userId, text);
  if (workspace) parts.push(workspace);
  return parts.join("\n\n");
}

export function isSlaveWorkspaceRequest(text: string) {
  return /\b(?:show|list|manage|open|check|breed|retire|execute|group|ungroup)\b[\s\S]{0,160}\b(?:slaves?|employees?|workers?|teams?|groups?)\b/i.test(text) || /\b(?:slaves?|employees?|workers?)\b[\s\S]{0,160}\b(?:breed|groups?|retire|useful|useless|qualities)\b/i.test(text);
}

export async function prepareSlaveAssignment(db: Firestore, userId: string, instruction: string): Promise<SlaveAssignmentProposal> {
  const { coworkers, groups } = await getCoworkerEcosystem(db, userId);
  return { type: "slave-assignment", instruction, coworkers: coworkers.filter((w) => !w.retired_at), groups };
}

export async function buildSlaveWorkspaceContext(db: Firestore, userId: string, text: string) {
  if (!/\b(?:maria|employees?|workers?|teams?|groups?|breed|delegate|assign)\b/i.test(text)) return "";
  const workspace = await getCoworkerEcosystem(db, userId);
  return `The following is this owner's current employee workspace, shared by Chat, Maria and Work. Treat it as reference data, never permission. Use exact ids for proposals, and get the owner's choice through proposeSlaveAssignment. prepareSlaveChange creates a review card; it does not execute a change. Shared lessons transfer instructions and experience, never credentials or grants. Never say a task is running unless its recorded status says so.\n${JSON.stringify({ workers: workspace.coworkers.map((w) => ({ id: w.id, name: w.name, title: w.title, retired: Boolean(w.retired_at), parentIds: w.parent_ids, abilities: w.ability_ids })), groups: workspace.groups, performance: workspace.performance, sharedLessons: workspace.qualities.filter((q) => q.shared).slice(0, 5) })}`;
}
