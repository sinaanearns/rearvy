import type { Firestore } from "firebase-admin/firestore";

import { ingestDocument } from "@/lib/knowledge/ingestion-pipeline";
import type { getEmbedding } from "@/lib/knowledge/embedder";
import { listVisibleDocuments } from "@/lib/knowledge/lifecycle";
import type { TenantContext } from "@/lib/tenancy/context";
import type { Visibility } from "@/lib/tenancy/visibility";

/**
 * Teaching Rearvy how the business does a job. The owner (or an employee) says "when a client asks for a refund,
 * I check the order, offer a replacement first, and only refund under 30 days"; that becomes a playbook every
 * worker can find the next time the same situation comes up. A playbook is an ordinary company knowledge
 * document, so it already has everything knowledge has: search by meaning, who may see it, edit and delete with a
 * receipt, and anything learned from it is switched off when it changes. Nothing here grants a worker a tool or
 * skips an approval; a playbook only tells it how the business prefers the work done.
 */

export const PLAYBOOK_SOURCE = "playbook";
const MAX_STEPS = 20;

export type PlaybookInput = {
  title: string;
  /** The situation this applies to, in the teacher's words. */
  whenToUse: string;
  steps: string[];
  /** Things never to do in this situation. */
  never?: string[];
  /** When to stop and ask a person. */
  askAPersonWhen?: string;
  visibility?: Visibility;
};

export class PlaybookError extends Error {}

const clean = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);

/** The text stored and searched: plain, ordered, and readable by a model or a person. */
export function renderPlaybook(input: PlaybookInput, taughtBy: string): string {
  const title = clean(input.title, 120);
  const when = clean(input.whenToUse, 400);
  const steps = input.steps.map((step) => clean(step, 300)).filter(Boolean).slice(0, MAX_STEPS);
  if (!title || !when) throw new PlaybookError("A playbook needs a title and when it applies.");
  if (steps.length === 0) throw new PlaybookError("A playbook needs at least one step.");
  const lines = [`Playbook: ${title}`, `Use when: ${when}`, "Steps:", ...steps.map((step, index) => `${index + 1}. ${step}`)];
  const never = (input.never ?? []).map((item) => clean(item, 200)).filter(Boolean).slice(0, 10);
  if (never.length) lines.push("Never:", ...never.map((item) => `- ${item}`));
  const ask = clean(input.askAPersonWhen ?? "", 300);
  if (ask) lines.push(`Ask a person when: ${ask}`);
  lines.push(`Taught by: ${clean(taughtBy, 80) || "the owner"}`);
  return lines.join("\n");
}

export async function savePlaybook(
  db: Firestore,
  tenant: TenantContext,
  input: PlaybookInput,
  options: { taughtBy: string; embed?: typeof getEmbedding }
): Promise<{ id: string; title: string; steps: number }> {
  if (tenant.role === "public") throw new PlaybookError("Only the business's own people can teach a playbook.");
  const text = renderPlaybook(input, options.taughtBy);
  const id = await ingestDocument({
    db,
    embed: options.embed,
    userId: tenant.userId,
    tenant,
    visibility: input.visibility,
    title: `Playbook: ${clean(input.title, 120)}`,
    sourceType: "text",
    sourceIdentifier: PLAYBOOK_SOURCE,
    text,
  });
  return { id, title: clean(input.title, 120), steps: text.split("\n").filter((line) => /^\d+\. /.test(line)).length };
}

export async function listPlaybooks(db: Firestore, tenant: TenantContext) {
  const documents = await listVisibleDocuments(db, tenant);
  return documents
    .filter((document) => document.sourceIdentifier === PLAYBOOK_SOURCE)
    .map((document) => ({ id: document.id, title: document.title.replace(/^Playbook: /, ""), visibility: document.visibility ?? null, updatedAt: document.updatedAt }));
}
