import { tool } from "ai";
import { z } from "zod";

import type { ToolContext } from "../types";
import {
  archiveAutomation,
  cancelRun,
  catalog,
  createAutomationContext,
  editAutomation,
  getAutomation,
  getRuns,
  importN8n,
  listAutomations,
  manageSecrets,
  manageTables,
  pendingApprovals,
  restoreVersion,
  resolveApproval,
  retryRun,
  rotateWebhook,
  runAutomation,
  runNeedsApproval,
  saveAutomation,
  setActive,
  testAutomation,
  useTemplate,
  type AutomationContext,
  type PatchOperation,
} from "@/lib/flows/api";
import { connect as connectServer, listConnections } from "@/lib/flows/connections";
import { createInstructionAutomation } from "@/lib/flows/editor";
import { DEFAULT_FORM, describeForm, toParams, type ScheduleForm } from "@/lib/flows/schedule-form";
import { FlowError, FlowValidationError } from "@/lib/flows/types";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("AutomationTools");

/**
 * Rearvy's automation tools. These are the only way automations are built,
 * tested, run and managed: Rearvy uses them from chat on the owner's behalf.
 * Anything that sends something, changes something, or switches an automation
 * on stops at the chat approval card first (`needsApproval`) and carries a
 * plain-language `requestedAction` the owner reads before deciding.
 */

const contexts = new WeakMap<ToolContext, AutomationContext>();

function automationContext(ctx: ToolContext): AutomationContext {
  let existing = contexts.get(ctx);
  if (!existing) {
    existing = createAutomationContext(ctx.adminDb, ctx.userId, ctx.chatId ?? null);
    contexts.set(ctx, existing);
  }
  return existing;
}

type ToolFailure = { ok: false; error: string; issues?: string[] };

async function guarded<T>(fn: () => Promise<T>): Promise<T | ToolFailure> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof FlowValidationError) return { ok: false, error: error.message, issues: error.issues };
    if (error instanceof FlowError) return { ok: false, error: error.message };
    log.error("Automation tool failed:", error);
    return { ok: false, error: "That automation action failed unexpectedly. Try again, or ask the owner to check the run history." };
  }
}

const requestedAction = z
  .string()
  .min(12)
  .max(400)
  .describe(
    "One plain sentence the owner reads on the approval card: exactly what will happen and what it can change, e.g. \"Switch on 'Daily digest': every weekday at 09:00 it posts yesterday's revenue summary here. Nothing leaves Rearvy.\""
  );

const nodeSchema = z.object({
  name: z.string().describe("Unique step name, e.g. \"Check stock\". Used in connections and in {{ $(\"Check stock\") }} expressions."),
  type: z.string().describe("Node type from the catalog, e.g. trigger.schedule, core.if, app.tool, app.http, ai.classify, data.set"),
  parameters: z.record(z.string(), z.unknown()).optional().describe("Parameters for this node type (see automationCatalog topic=node)."),
  settings: z.record(z.string(), z.unknown()).optional().describe("Optional: disabled, retryOnFail, maxTries, waitBetweenTriesMs, onError (stop|continue|error_output), alwaysOutputData, executeOnce, timeoutMs, notes."),
});

const connectionSchema = z.object({
  from: z.string().describe("Source step name."),
  to: z.string().describe("Target step name."),
  output: z.string().optional().describe("Source output name (default: its first output). e.g. \"true\"/\"false\" for core.if, \"approved\" for core.approval."),
  input: z.number().int().min(0).max(7).optional().describe("Target input number (only core.merge and data.compare have two)."),
});

export function automationCatalog(ctx: ToolContext) {
  return tool({
    description:
      "Learn how to build automations (n8n-style workflows that Rearvy builds, tests, runs and manages from chat). Call this BEFORE designing one: topic=overview lists node types and concepts; node (with node=<type>) gives exact parameters; expressions explains {{ }}; tools lists Rearvy tools an automation can call with their safety class; templates lists ready-made automations; limits shows plan limits.",
    inputSchema: z.object({
      topic: z.enum(["overview", "node", "expressions", "tools", "templates", "limits"]).optional().default("overview"),
      node: z.string().optional().describe("For topic=node: the node type, e.g. app.http"),
      category: z.enum(["trigger", "flow", "data", "app", "ai", "storage"]).optional(),
      search: z.string().optional().describe("Filter node types or tools by keyword."),
      templateId: z.string().optional().describe("For topic=templates: show one template's inputs."),
    }),
    execute: async (input) => guarded(() => catalog(automationContext(ctx), input)),
  });
}

export function saveAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Create (omit id) or fully replace (give id) an automation from a complete definition: nodes + connections. It is validated against the catalog and safety rules and only saved if valid; otherwise you get every problem to fix. New automations are saved as drafts (nothing runs). Always give assumptions and an honest confidenceScore. Sending/publishing steps must sit behind a core.approval node. Then run testAutomation and ask the owner before activating.",
    inputSchema: z.object({
      id: z.string().optional().describe("Omit to create. Give an existing id to replace its whole definition."),
      name: z.string().max(100).optional().describe("Required when creating."),
      description: z.string().max(500).optional(),
      nodes: z.array(nodeSchema).min(1).max(60),
      connections: z.array(connectionSchema).max(150).optional().default([]),
      settings: z
        .object({
          timezone: z.string().optional().describe("IANA timezone for schedules and dates, e.g. Europe/London. Default UTC."),
          errorFlowId: z.string().nullable().optional().describe("Id of an automation with a trigger.error node to run when this one fails."),
          notifyOnFailure: z.boolean().optional().describe("Tell the owner in chat when a background run fails (default true)."),
          maxRunSeconds: z.number().optional(),
          concurrency: z.enum(["allow", "skip"]).optional().describe("skip: do not start a scheduled/webhook run while one is in progress."),
        })
        .optional(),
      assumptions: z.array(z.string()).max(10).describe("What you assumed because the owner did not say. Be specific."),
      confidenceScore: z.number().min(0).max(1).describe("How sure you are this does what the owner wants (0-1)."),
      tags: z.array(z.string()).max(8).optional(),
      expectedVersion: z.number().int().optional().describe("When replacing: the version you based your change on."),
    }),
    execute: async (input) => guarded(() => saveAutomation(automationContext(ctx), { ...input, originChatId: ctx.chatId ?? null })),
  });
}

const operationSchema = z.object({
  op: z.enum(["addNode", "updateNode", "removeNode", "connect", "disconnect", "setSettings"]),
  node: nodeSchema.optional().describe("addNode: the new node."),
  name: z.string().optional().describe("updateNode / removeNode: the step's current name."),
  newName: z.string().optional().describe("updateNode: rename the step (connections follow)."),
  parameters: z.record(z.string(), z.unknown()).optional().describe("updateNode: parameters to change (merged unless replaceParameters)."),
  replaceParameters: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional().describe("updateNode: node settings to change; setSettings: automation settings to change."),
  from: z.string().optional().describe("connect / disconnect: source step."),
  to: z.string().optional().describe("connect / disconnect: target step."),
  output: z.string().optional(),
  input: z.number().int().optional(),
});

function toPatchOperations(raw: Array<z.infer<typeof operationSchema>>): { operations: PatchOperation[]; errors: string[] } {
  const operations: PatchOperation[] = [];
  const errors: string[] = [];
  raw.forEach((o, index) => {
    const at = `operation ${index + 1} (${o.op})`;
    switch (o.op) {
      case "addNode":
        if (!o.node) errors.push(`${at}: needs 'node'.`);
        else operations.push({ op: "addNode", node: { name: o.node.name, type: o.node.type, parameters: o.node.parameters, settings: o.node.settings as never } });
        break;
      case "updateNode":
        if (!o.name) errors.push(`${at}: needs 'name'.`);
        else operations.push({ op: "updateNode", name: o.name, newName: o.newName, parameters: o.parameters, replaceParameters: o.replaceParameters, settings: o.settings as never });
        break;
      case "removeNode":
        if (!o.name) errors.push(`${at}: needs 'name'.`);
        else operations.push({ op: "removeNode", name: o.name });
        break;
      case "connect":
        if (!o.from || !o.to) errors.push(`${at}: needs 'from' and 'to'.`);
        else operations.push({ op: "connect", from: o.from, to: o.to, output: o.output, input: o.input });
        break;
      case "disconnect":
        if (!o.from || !o.to) errors.push(`${at}: needs 'from' and 'to'.`);
        else operations.push({ op: "disconnect", from: o.from, to: o.to, output: o.output });
        break;
      case "setSettings":
        if (!o.settings) errors.push(`${at}: needs 'settings'.`);
        else operations.push({ op: "setSettings", settings: o.settings });
        break;
    }
  });
  return { operations, errors };
}

export function editAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Change an existing automation with small operations (add/update/remove a step, connect/disconnect, change settings) instead of resending the whole definition; or restore an earlier version. The result is validated and saved only if valid. If an ACTIVE automation gains a new action (a send, write or HTTP call), it is paused until the owner activates it again.",
    inputSchema: z.object({
      id: z.string(),
      operations: z.array(operationSchema).max(40).optional().default([]),
      restoreVersion: z.number().int().optional().describe("Restore this earlier version instead of applying operations."),
      name: z.string().max(100).optional(),
      description: z.string().max(500).optional(),
      tags: z.array(z.string()).max(8).optional(),
      assumptions: z.array(z.string()).max(10).optional(),
      expectedVersion: z.number().int().optional(),
    }),
    execute: async (input) =>
      guarded(async () => {
        const c = automationContext(ctx);
        if (input.restoreVersion !== undefined) return restoreVersion(c, input.id, input.restoreVersion);
        const { operations, errors } = toPatchOperations(input.operations);
        if (errors.length > 0) return { saved: false as const, errors, warnings: [] as string[] };
        return editAutomation(c, { id: input.id, operations, name: input.name, description: input.description, tags: input.tags, assumptions: input.assumptions, expectedVersion: input.expectedVersion });
      }),
  });
}

export function getAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Show the owner's automations. Without id: a list (status, triggers, next run, last result, plan limits). With id: the full picture — outline, diagram, assumptions, what it does, validation, recent runs, version history, and optionally the full definition.",
    inputSchema: z.object({
      id: z.string().optional(),
      status: z.enum(["draft", "active", "paused", "archived"]).optional().describe("List filter."),
      includeDefinition: z.boolean().optional().default(false).describe("With id: also return the nodes and connections (needed before editing from scratch)."),
      recentRuns: z.number().int().min(1).max(20).optional().default(5),
    }),
    execute: async ({ id, status, includeDefinition, recentRuns }) =>
      guarded(async () =>
        id
          ? await getAutomation(automationContext(ctx), id, { includeDefinition, recentRuns })
          : await listAutomations(automationContext(ctx), { status, includeArchived: status === "archived" })
      ),
  });
}

export function testAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Safely test an automation end to end. Read-only steps (web, data lookups, AI analysis) really run; every send, write, HTTP POST, table or variable change, notification and approval is only DESCRIBED, never performed. Optionally pass input as the trigger data. Returns each step's result. Use before activating and after every change.",
    inputSchema: z.object({
      id: z.string(),
      input: z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]).optional().describe("Trigger data, e.g. a sample webhook body. Defaults to the trigger's sample data."),
      trigger: z.string().optional().describe("Which trigger step to start from, if there are several."),
    }),
    execute: async ({ id, input, trigger }) => guarded(() => testAutomation(automationContext(ctx), id, { input, trigger })),
  });
}

export function runAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Run an automation for real, once, now. If it can send, write or call outside services the owner gets an approval card first. A run can pause for approvals or waits; the result says so. Prefer testAutomation first.",
    needsApproval: async ({ id }) => {
      try {
        return await runNeedsApproval(automationContext(ctx), id);
      } catch {
        return true;
      }
    },
    inputSchema: z.object({
      id: z.string(),
      input: z.union([z.record(z.string(), z.unknown()), z.array(z.record(z.string(), z.unknown()))]).optional(),
      trigger: z.string().optional(),
      requestedAction,
    }),
    execute: async ({ id, input, trigger }) => guarded(() => runAutomation(automationContext(ctx), id, { input, trigger })),
  });
}

export function manageAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Switch an automation on or off, archive it, or issue a new webhook URL. activate: turns on its schedule/webhook so it runs by itself (the owner approves this; before calling, tell them what it will do and how often). pause: stops it running by itself. archive: retire it (history is kept). rotate_webhook: new private URL for a webhook trigger (the old one stops working; shown once).",
    needsApproval: async ({ action }) => action === "activate" || action === "archive",
    inputSchema: z.object({
      id: z.string(),
      action: z.enum(["activate", "pause", "archive", "rotate_webhook"]),
      webhookNode: z.string().optional().describe("rotate_webhook: the webhook trigger step."),
      requestedAction,
    }),
    execute: async ({ id, action, webhookNode }) =>
      guarded(async () => {
        const c = automationContext(ctx);
        if (action === "activate") return setActive(c, id, true);
        if (action === "pause") return setActive(c, id, false);
        if (action === "archive") return archiveAutomation(c, id);
        if (!webhookNode) throw new FlowError("validation", "rotate_webhook needs webhookNode.");
        return rotateWebhook(c, id, webhookNode);
      }),
  });
}

export function automationRunsTool(ctx: ToolContext) {
  return tool({
    description:
      "Look at automation runs. list: recent runs (filter by automationId/status). get: one run with every step's result (give node to see that step's actual output). pending_approvals: runs waiting for the owner's yes/no. retry: continue a failed run from the failed step (asks the owner first). cancel: stop a run. approve / reject: record the owner's decision on a paused run — only after they have told you their decision; an approval card is shown for approve.",
    needsApproval: async ({ action }) => action === "approve" || action === "retry",
    inputSchema: z.object({
      action: z.enum(["list", "get", "pending_approvals", "retry", "cancel", "approve", "reject"]),
      runId: z.string().optional(),
      automationId: z.string().optional(),
      status: z.enum(["queued", "running", "waiting", "success", "failed", "canceled"]).optional(),
      node: z.string().optional().describe("get: step whose output to show. approve/reject: the approval step (needed if the run has several)."),
      limit: z.number().int().min(1).max(30).optional(),
      note: z.string().max(500).optional().describe("approve / reject: the owner's comment, if any."),
      requestedAction: requestedAction.optional(),
    }),
    execute: async (input) =>
      guarded(async () => {
        const c = automationContext(ctx);
        const needRun = () => {
          if (!input.runId) throw new FlowError("validation", `${input.action} needs runId.`);
          return input.runId;
        };
        switch (input.action) {
          case "list": return getRuns(c, { automationId: input.automationId, status: input.status, limit: input.limit });
          case "get": return getRuns(c, { runId: needRun(), node: input.node });
          case "pending_approvals": return { approvals: await pendingApprovals(c) };
          case "retry": return retryRun(c, needRun());
          case "cancel": return cancelRun(c, needRun());
          case "approve": return resolveApproval(c, { runId: needRun(), node: input.node, decision: "approved", note: input.note });
          default: return resolveApproval(c, { runId: needRun(), node: input.node, decision: "rejected", note: input.note });
        }
      }),
  });
}

export function automationStorageTool(ctx: ToolContext) {
  return tool({
    description:
      "Manage what automations remember and the secrets they use. Tables (leads, seen orders, counters): tables_list, rows, count, upsert, delete_rows. Secrets for authenticated API calls (used as {{ $secrets.NAME }} in HTTP steps): secret_list (names only), secret_set, secret_delete. Secret values are stored encrypted and can never be read back; never repeat one in chat.",
    needsApproval: async ({ action }) => action === "delete_rows" || action === "secret_delete",
    inputSchema: z.object({
      action: z.enum(["tables_list", "rows", "count", "upsert", "delete_rows", "secret_list", "secret_set", "secret_delete"]),
      table: z.string().optional().describe("Table name (lowercase letters, numbers, underscores)."),
      filter: z.record(z.string(), z.unknown()).optional().describe("Rows whose fields equal these values."),
      key: z.string().optional().describe("upsert: the row's unique key."),
      data: z.record(z.string(), z.unknown()).optional().describe("upsert: the fields to store."),
      limit: z.number().int().min(1).max(1000).optional(),
      name: z.string().optional().describe("Secret name, e.g. SHOP_API_KEY."),
      value: z.string().optional().describe("secret_set: the secret value."),
      requestedAction: requestedAction.optional(),
    }),
    execute: async (input) =>
      guarded(async () => {
        const c = automationContext(ctx);
        switch (input.action) {
          case "tables_list": return manageTables(c, { action: "list" });
          case "rows": return manageTables(c, { action: "rows", table: input.table, filter: input.filter, limit: input.limit });
          case "count": return manageTables(c, { action: "count", table: input.table, filter: input.filter });
          case "upsert": return manageTables(c, { action: "upsert", table: input.table, key: input.key, data: input.data });
          case "delete_rows": return manageTables(c, { action: "delete_rows", table: input.table, filter: input.filter, limit: input.limit });
          case "secret_list": return manageSecrets(c, { action: "list" });
          case "secret_set": return manageSecrets(c, { action: "set", name: input.name, value: input.value });
          default: return manageSecrets(c, { action: "delete", name: input.name });
        }
      }),
  });
}

export function importAutomationTool(ctx: ToolContext) {
  return tool({
    description:
      "Create an automation from a ready-made template (source=template, e.g. daily-revenue-digest) or from an n8n workflow export the owner pasted (source=n8n). n8n imports convert core nodes; anything unsupported becomes a step that fails loudly and is listed in the report; Code nodes are not supported. Result is a draft; test it, then ask before activating.",
    inputSchema: z.object({
      source: z.enum(["template", "n8n"]),
      templateId: z.string().optional(),
      values: z.record(z.string(), z.unknown()).optional().describe("template: values for its inputs (time, timezone, url, ...)."),
      workflow: z.union([z.string(), z.record(z.string(), z.unknown())]).optional().describe("n8n: the exported workflow JSON (text or object)."),
      name: z.string().max(100).optional(),
      save: z.boolean().optional().default(true).describe("false: only convert and validate, do not save."),
    }),
    execute: async (input) =>
      guarded(async () => {
        const c = automationContext(ctx);
        if (input.source === "template") {
          if (!input.templateId) throw new FlowError("validation", "source=template needs templateId (see automationCatalog topic=templates).");
          return useTemplate(c, { templateId: input.templateId, values: input.values, name: input.name, save: input.save });
        }
        if (input.workflow === undefined) throw new FlowError("validation", "source=n8n needs the workflow JSON.");
        return importN8n(c, { workflow: input.workflow, save: input.save, name: input.name });
      }),
  });
}

const DAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

/**
 * Grok-style scheduling from chat: one call turns "do X every hour" into an
 * instruction automation (schedule + AI worker) whose run reports post back
 * into this chat. It always stops at the approval card first, because it
 * creates something that keeps running on its own.
 */
export function scheduleTaskTool(ctx: ToolContext) {
  return tool({
    description:
      "Schedule a recurring task: Rearvy's AI worker carries out the instructions on its own on the schedule, and each run's report is posted back in this chat (and listed on the Automations page). Use this whenever the user asks for something to happen repeatedly or later ('every morning...', 'hourly...', 'each Monday...', 'remind me daily to...'), when one AI worker with tools can do it. For multi-step logic with webhooks, branches or data tables use saveAutomation instead. Write complete, self-contained instructions (the worker will not see this conversation). access: standard = research, read connected apps and draft; routine = also calendar events, notes, files, memories; full = also SEND emails/messages and POST through Gmail, Slack and the user's connected Composio, Zapier or n8n apps - use full only when the user explicitly wants things sent or posted automatically. The user approves on a card before anything is created.",
    needsApproval: true,
    inputSchema: z.object({
      name: z.string().min(2).max(100).describe("Short name, e.g. \"Gulf Manpower Cold Emails\"."),
      instructions: z.string().min(10).max(8000).describe("Everything the worker must do on each run, written as a standalone brief."),
      frequency: z.enum(["hourly", "daily", "weekly", "monthly"]),
      days: z.array(z.enum(DAY_NAMES)).optional().describe("hourly/daily/weekly: which days. Omit for every day (weekly defaults to Monday)."),
      time: z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/).optional().describe("daily/weekly/monthly: HH:MM in the user's local time. Default 09:00."),
      startHour: z.number().int().min(0).max(23).optional().describe("hourly: first hour of the window, 0-23. Default 0."),
      endHour: z.number().int().min(0).max(23).optional().describe("hourly: last hour of the window, 0-23. Default 23."),
      dayOfMonth: z.number().int().min(1).max(31).optional().describe("monthly: day of the month."),
      access: z.enum(["standard", "routine", "full"]).default("standard"),
      notify: z.boolean().default(true).describe("Post each run's report in this chat."),
      requestedAction,
    }),
    execute: async (input) =>
      guarded(async () => {
        const days = input.days?.length ? input.days.map((d) => DAY_NAMES.indexOf(d)) : input.frequency === "weekly" ? [1] : [0, 1, 2, 3, 4, 5, 6];
        const form: ScheduleForm = {
          ...DEFAULT_FORM,
          frequency: input.frequency,
          days,
          time: input.time ? input.time.padStart(5, "0") : DEFAULT_FORM.time,
          startHour: input.startHour ?? 0,
          endHour: input.endHour ?? 23,
          dayOfMonth: input.dayOfMonth ?? 1,
        };
        const detail = await createInstructionAutomation(automationContext(ctx), {
          name: input.name,
          instructions: input.instructions,
          access: input.access,
          notify: input.notify,
          schedule: toParams(form),
          timezone: ctx.timeZone ?? undefined,
        });
        return {
          ok: true,
          kind: "scheduled_task",
          id: detail.id,
          name: detail.name,
          status: detail.status,
          schedule: describeForm(form),
          timezone: detail.timezone,
          access: input.access,
          instructions: input.instructions.slice(0, 400),
          nextRunAt: detail.nextRunAt,
          manageUrl: "/automations",
        };
      }),
  });
}

/**
 * Rearvy connects MCP servers itself (Composio, Zapier, n8n or any remote MCP
 * URL) when a task needs one, instead of the owner setting them up in a
 * marketplace. A server that signs people in returns a sign-in link the chat
 * shows as a button; the connector is saved once they finish.
 */
export function connectMcpServerTool(ctx: ToolContext) {
  return tool({
    description:
      "Connect an MCP server so Rearvy and its automations can use its tools: Composio (https://connect.composio.dev/mcp, for Gmail, LinkedIn, X, Slack, HubSpot and 1,000+ apps), Zapier (the user's mcp.zapier.com server URL), n8n (an MCP Server Trigger URL) or any other remote https MCP server. Use it when the user asks to connect one, or when a task needs an app that only such a server offers. action list shows what is already connected; check it first. If the server needs a sign-in, the result has a signInUrl the user opens; tell them to sign in and come back. Never ask the user for passwords or API keys in chat.",
    needsApproval: async ({ action }) => action === "connect",
    inputSchema: z.object({
      action: z.enum(["list", "connect"]),
      name: z.string().max(40).optional().describe("connect: a short name, e.g. \"composio\"."),
      url: z.string().max(2048).optional().describe("connect: the server's https MCP URL."),
      description: z.string().max(160).optional().describe("connect: one short line on what this server lets Rearvy do, shown on the install card."),
      requestedAction: requestedAction.optional(),
    }),
    execute: async ({ action, name, url }) =>
      guarded(async () => {
        const c = automationContext(ctx);
        if (action === "list") {
          const connections = await listConnections(c.db, c.userId);
          return { ok: true, kind: "mcp_connectors", connections: connections.map((x) => ({ name: x.name, host: x.host, tools: x.toolCount, healthy: x.healthy })) };
        }
        const serverUrl = url || (name?.trim().toLowerCase() === "composio" ? "https://connect.composio.dev/mcp" : undefined);
        if (!serverUrl) throw new FlowError("validation", "connect needs the server URL. Ask the user for it (Zapier and n8n URLs are personal).");
        // Composio answers in under a second, so a long wait means something on
        // our side (storage, network) is stuck; end it with a message, not a spinner.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const result = await Promise.race([
          connectServer(c.db, c.userId, { name, url: serverUrl }, `${c.baseUrl}/api/automations/connections/oauth/callback`),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new FlowError("validation", "Connecting took too long. Try again in a minute.")), 45_000);
          }),
        ]).finally(() => clearTimeout(timer));
        if ("signInUrl" in result) {
          return { ok: true, kind: "mcp_sign_in", name: name || "MCP server", signInUrl: result.signInUrl, next: "Ask the user to open the sign-in link; the connector is ready once they finish and come back." };
        }
        return { ok: true, kind: "mcp_connected", name: result.connection.name, host: result.connection.host, tools: result.connection.toolCount };
      }),
  });
}

/** Every automation tool, keyed by the name the model sees. */
export function getAutomationTools(ctx: ToolContext) {
  return {
    automationCatalog: automationCatalog(ctx),
    scheduleTask: scheduleTaskTool(ctx),
    connectMcpServer: connectMcpServerTool(ctx),
    saveAutomation: saveAutomationTool(ctx),
    editAutomation: editAutomationTool(ctx),
    getAutomation: getAutomationTool(ctx),
    testAutomation: testAutomationTool(ctx),
    runAutomation: runAutomationTool(ctx),
    manageAutomation: manageAutomationTool(ctx),
    automationRuns: automationRunsTool(ctx),
    automationStorage: automationStorageTool(ctx),
    importAutomation: importAutomationTool(ctx),
  };
}

export const AUTOMATION_TOOL_NAMES = [
  "automationCatalog",
  "scheduleTask",
  "connectMcpServer",
  "saveAutomation",
  "editAutomation",
  "getAutomation",
  "testAutomation",
  "runAutomation",
  "manageAutomation",
  "automationRuns",
  "automationStorage",
  "importAutomation",
] as const;
