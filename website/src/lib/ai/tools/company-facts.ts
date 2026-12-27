import { tool } from "ai";
import { z } from "zod";

import {
  CompanyFactError,
  keyHash,
  type SetFactResult,
} from "@/lib/company-facts/facts";
import {
  factsTenantFor,
  forgetCompanyFact,
  loadCompanyFacts,
  setCompanyFacts,
  undoCompanyFact,
} from "@/lib/company-facts/store";
import { writeReceipt } from "@/lib/data-lifecycle/receipts";
import { taintExamplesFrom } from "@/lib/learning/examples";
import { sweepMemoriesMentioning } from "@/lib/company-facts/sweep";
import { soloTenant } from "@/lib/tenancy/context";
import { visibleFacts } from "@/lib/company-facts/facts";
import type { ToolContext } from "../types";

const tenantOf = (ctx: ToolContext) => ctx.tenant ?? soloTenant(ctx.userId);

/**
 * The company's current facts, edited by talking: "we're not GYT any more, we're UYI". The facts are in the
 * prompt already, so the model sees the existing key and reuses it; setting the same key replaces the value and
 * keeps the old one for undo. These are lasting facts about the business, not tasks, notes or secrets.
 */

function describe(result: SetFactResult) {
  return {
    key: result.fact.key,
    value: result.fact.value,
    previousValue: result.previous,
    changed: result.changed,
    created: result.created,
    canUndo: result.fact.history.length > 0,
    // The person must be told exactly what changed, especially for names, prices, owners and contact details.
    instruction: !result.changed
      ? "It already had that value; say nothing changed."
      : result.fact.sensitive
        ? `Say plainly what you changed (${result.previous ? `"${result.previous}" to ` : ""}"${result.fact.value}") and that they can ask you to undo it.`
        : "Confirm briefly. They can ask you to undo it.",
  };
}

function failure(error: unknown) {
  if (error instanceof CompanyFactError) return { ok: false as const, error: error.message, code: error.code };
  throw error;
}

export function setCompanyFactTool(ctx: ToolContext) {
  return tool({
    description:
      "Save or correct lasting facts about the person's business. Pass EVERY fact stated in their message in one call, one entry per fact: company_name, main_product, owner, opening_hours, pricing, and so on. If a key already exists in COMPANY FACTS this REPLACES its value (use it for corrections: 'we are now called UYI'). Use short snake_case keys and reuse existing keys. Not for tasks, one-off requests or passwords.",
    inputSchema: z.object({
      facts: z
        .array(
          z.object({
            key: z.string().min(1).max(60).describe("Short snake_case name, for example company_name. Reuse the key already listed."),
            value: z.string().min(1).max(500).describe("The value, in one short line."),
            visibility: z
              .enum(["owner", "staff", "public"])
              .optional()
              .describe("Who may see it: owner (only the owner), staff (default: owner and employees), public (also fine to tell clients). Leave out unless they say."),
          })
        )
        .min(1)
        .max(10),
    }),
    execute: async ({ facts }) => {
      try {
        const tenant = tenantOf(ctx);
        const results = await setCompanyFacts(ctx.adminDb, factsTenantFor(tenant.tenantId), facts, { by: ctx.userId, source: ctx.chatId ?? null, role: tenant.role });
        // A correction makes older notes that repeat the old value wrong: switch those off so they stop contradicting it.
        let memoriesSwitchedOff = 0;
        for (const result of results) {
          if (result.changed && !result.created && result.previous) {
            // Learning examples written from the old value must not be used again either.
            await taintExamplesFrom(ctx.adminDb, tenant.tenantId, [`fact:${result.fact.key}`], "source_changed").catch(() => 0);
            const affected = await sweepMemoriesMentioning(ctx.adminDb, ctx.userId, result.previous, "deactivate").catch(() => 0);
            memoriesSwitchedOff += affected;
            if (affected > 0) {
              await writeReceipt(ctx.adminDb, { tenantId: tenant.tenantId, userId: ctx.userId, kind: "company_fact", action: "replaced", subject: result.fact.key, counts: { memories_switched_off: affected } }).catch(() => undefined);
            }
          }
        }
        const described = results.map(describe);
        return {
          ok: true as const,
          saved: described,
          memoriesSwitchedOff,
          instruction: described.map((item) => item.instruction).join(" "),
        };
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function undoCompanyFactTool(ctx: ToolContext) {
  return tool({
    description: "Put a company fact back to its previous value (for example when they say 'no, undo that' or 'it was GYT before').",
    inputSchema: z.object({ key: z.string().min(1).max(60) }),
    execute: async ({ key }) => {
      try {
        const tenant = tenantOf(ctx);
        return { ok: true as const, ...describe(await undoCompanyFact(ctx.adminDb, factsTenantFor(tenant.tenantId), { key, by: ctx.userId, role: tenant.role })) };
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function forgetCompanyFactTool(ctx: ToolContext) {
  return tool({
    description:
      "Permanently delete a company fact and its history when the person says it is wrong, no longer true or should be forgotten. It is really removed, not hidden.",
    inputSchema: z.object({ key: z.string().min(1).max(60) }),
    execute: async ({ key }) => {
      try {
        const tenant = tenantOf(ctx);
        const removed = await forgetCompanyFact(ctx.adminDb, factsTenantFor(tenant.tenantId), { key, by: ctx.userId, role: tenant.role });
        // Deleting means deleting: notes that repeat the value go with it, and a receipt records that it happened.
        let memoriesDeleted = 0;
        let receiptCode: string | null = null;
        if (removed.removed) {
          await taintExamplesFrom(ctx.adminDb, tenant.tenantId, [`fact:${removed.key}`], "source_deleted").catch(() => 0);
          if (removed.removedValue) memoriesDeleted = await sweepMemoriesMentioning(ctx.adminDb, ctx.userId, removed.removedValue, "delete").catch(() => 0);
          receiptCode = (
            await writeReceipt(ctx.adminDb, { tenantId: tenant.tenantId, userId: ctx.userId, kind: "company_fact", action: "deleted", subject: removed.key, counts: { memories: memoriesDeleted } }).catch(() => null)
          )?.code ?? null;
        }
        return {
          ok: true as const,
          removed: removed.removed,
          key: removed.key,
          memoriesDeleted,
          receipt: receiptCode,
          instruction: removed.removed
            ? `Say it was deleted for good${memoriesDeleted ? `, along with ${memoriesDeleted} saved note${memoriesDeleted === 1 ? "" : "s"} that repeated it` : ""}${receiptCode ? ` (receipt ${receiptCode})` : ""}.`
            : "There was no such fact; say so and offer to list what is stored.",
        };
      } catch (error) {
        return failure(error);
      }
    },
  });
}

export function listCompanyFactsTool(ctx: ToolContext) {
  return tool({
    description: "List every stored company fact with its key and value, when the person asks what Rearvy knows about their company.",
    inputSchema: z.object({}),
    execute: async () => {
      const tenant = tenantOf(ctx);
      const document = await loadCompanyFacts(ctx.adminDb, factsTenantFor(tenant.tenantId));
      const facts = visibleFacts(document, tenant.role)
        .sort((a, b) => a.key.localeCompare(b.key))
        .map((fact) => ({ key: fact.key, value: fact.value, visibility: fact.visibility, updatedAt: fact.updated_at, canUndo: fact.history.length > 0 }));
      return { count: facts.length, facts };
    },
  });
}

