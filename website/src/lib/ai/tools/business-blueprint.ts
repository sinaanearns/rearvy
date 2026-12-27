import { tool } from "ai";
import { z } from "zod";

import { buildBlueprint } from "@/lib/business-blueprint/blueprint";
import { visibleFacts } from "@/lib/company-facts/facts";
import { factsTenantFor, loadCompanyFacts } from "@/lib/company-facts/store";
import { soloTenant } from "@/lib/tenancy/context";
import type { ToolContext } from "../types";

/**
 * Turns "I run a bakery" into an operating plan for that kind of business: the questions still to ask, the
 * employees to hire, the routines to schedule and what to watch in competitors. It only returns the plan; the
 * assistant carries it out with the tools that already exist (setCompanyFact, hire, scheduleTask), each with the
 * owner's approval where one is needed.
 */
export function planBusinessSetupTool(ctx: ToolContext) {
  return tool({
    description:
      "ALWAYS call this first when the person describes what their business does or says 'set up' / 'run' / 'manage' their business, before any other tool, and before replying. Plan how Rearvy should run a business from a short description of what it does (for example 'we run a bakery in Leeds' or 'B2B SaaS for dentists'). Call it when the owner describes their business, asks you to set it up, run it or 'manage everything', or when no company facts are saved yet. It returns the questions still missing (ask them all in ONE message, then save the answers with setCompanyFact in one call), the employees to offer to hire, the routines to offer to schedule, and what to track about competitors. It changes nothing; do the steps it lists, asking the owner before hiring or scheduling.",
    inputSchema: z.object({
      description: z.string().trim().min(3).max(600).describe("What the business does, in the owner's words."),
      industry: z.string().max(30).optional().describe("Only to override the detected industry: food, retail, agency, software, health, realestate, trades, education, finance, logistics, general."),
    }),
    execute: async ({ description, industry }) => {
      const tenant = ctx.tenant ?? soloTenant(ctx.userId);
      const document = await loadCompanyFacts(ctx.adminDb, factsTenantFor(tenant.tenantId));
      const knownFactKeys = visibleFacts(document, tenant.role).map((fact) => fact.key);
      return { ok: true as const, blueprint: buildBlueprint({ description, knownFactKeys, industry }) };
    },
  });
}
