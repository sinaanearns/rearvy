import { FlowDate } from "../datetime";
import { p } from "../params";
import {
  SCHEDULE_MODES,
  WEEKDAY_NAMES,
  describeSchedule,
  validateScheduleParams,
  type ScheduleParams,
} from "../schedule";
import type { NodeTypeDef } from "../node-types";
import type { FlowItem } from "../types";

function passThrough(items: FlowItem[], fallback: Record<string, unknown>): FlowItem[] {
  return items.length > 0 ? items : [{ json: fallback }];
}

export const manualTrigger: NodeTypeDef = {
  type: "trigger.manual",
  label: "Manual trigger",
  category: "trigger",
  description:
    "Starts the automation when Rearvy runs it from chat. Whatever input is given to the run (or the sample data, when testing) becomes the first item.",
  params: [
    p.json("sampleData", "Example input used for test runs and for runs started without input. An object, e.g. {\"email\": \"a@b.com\"}.", { default: {} }),
  ],
  inputs: 0,
  isTrigger: true,
  outputs: () => ["main"],
  async execute(ctx) {
    const sample = ctx.params(0).sampleData;
    const fallback = sample && typeof sample === "object" && !Array.isArray(sample) ? (sample as Record<string, unknown>) : {};
    return { outputs: { main: passThrough(ctx.items, fallback) } };
  },
  examples: [{ title: "Run on demand", parameters: { sampleData: { customer: "Ada" } } }],
};

export const scheduleTrigger: NodeTypeDef = {
  type: "trigger.schedule",
  label: "Schedule trigger",
  category: "trigger",
  description:
    "Starts the automation on a repeating schedule. The first item has timestamp, date, time, weekday and the schedule's timezone. Schedules are checked by Rearvy's background scheduler, so the finest practical granularity is a few minutes.",
  params: [
    p.oneOf("mode", SCHEDULE_MODES, "interval: every N minutes. hourly: every hour at a minute. daily/weekly/monthly: at a time of day. cron: a 5-field cron expression.", { required: true }),
    p.num("everyMinutes", "For interval: minutes between runs (at least 5, still limited by the scheduler cadence).", { min: 1, max: 525_600 }),
    p.num("minute", "For hourly: minute past the hour, 0-59.", { min: 0, max: 59, default: 0 }),
    p.str("time", "For daily, weekly, monthly: time of day as HH:MM in the automation's timezone, e.g. \"09:00\"."),
    p.list("days", "For weekly: days to run, e.g. [\"mon\", \"wed\", \"fri\"]. Valid: " + WEEKDAY_NAMES.join(", ") + ".", p.str("day", "A weekday name")),
    p.num("dayOfMonth", "For monthly: day of the month, 1-31 (months without that day are skipped).", { min: 1, max: 31 }),
    p.str("cron", "For cron: five fields (minute hour day-of-month month day-of-week), e.g. \"*/30 9-17 * * 1-5\"."),
  ],
  inputs: 0,
  isTrigger: true,
  outputs: () => ["main"],
  validate: (params) => validateScheduleParams(params),
  async execute(ctx) {
    const now = FlowDate.now(ctx.run.timezone);
    return {
      outputs: {
        main: passThrough(ctx.items, {
          timestamp: now.toISO(),
          date: now.toDate(),
          time: now.format("HH:mm"),
          weekday: now.weekdayLong,
          timezone: ctx.run.timezone,
        }),
      },
    };
  },
  examples: [
    { title: "Every weekday at 9", parameters: { mode: "weekly", days: ["mon", "tue", "wed", "thu", "fri"], time: "09:00" } },
    { title: "Every 30 minutes", parameters: { mode: "interval", everyMinutes: 30 } },
  ],
};

export function describeScheduleNode(parameters: Record<string, unknown>, timezone: string): string {
  return describeSchedule(parameters as ScheduleParams, timezone);
}

export const webhookTrigger: NodeTypeDef = {
  type: "trigger.webhook",
  label: "Webhook trigger",
  category: "trigger",
  description:
    "Starts the automation when something sends an HTTP request to the automation's private webhook URL. The first item has method, query, headers and body (parsed JSON or text). The URL is created when the automation is activated and shown once.",
  params: [
    p.oneOf("method", ["ANY", "GET", "POST", "PUT", "PATCH", "DELETE"], "Which HTTP method to accept.", { default: "POST" }),
    p.oneOf("auth", ["none", "secret_header", "hmac_sha256"], "none: the private URL alone is the secret. secret_header: require an X-Rearvy-Secret header equal to a stored secret. hmac_sha256: require an X-Signature header holding the hex HMAC-SHA256 of the raw body, keyed by a stored secret.", { default: "none" }),
    p.str("secretName", "Name of a stored automation secret, required when auth is not none."),
    p.oneOf("responseMode", ["immediate", "last_node"], "immediate: reply 202 as soon as the run is queued. last_node: wait (up to about 25 seconds) and reply with the final node's first item.", { default: "immediate" }),
  ],
  inputs: 0,
  isTrigger: true,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (params.auth && params.auth !== "none" && !params.secretName) {
      issues.push("secretName is required when auth is not none.");
    }
    return issues;
  },
  async execute(ctx) {
    return { outputs: { main: passThrough(ctx.items, { method: "POST", query: {}, headers: {}, body: {} }) } };
  },
  examples: [{ title: "Receive a form submission", parameters: { method: "POST", auth: "none", responseMode: "immediate" } }],
};

export const subFlowTrigger: NodeTypeDef = {
  type: "trigger.sub_flow",
  label: "Called by another automation",
  category: "trigger",
  description:
    "Starts the automation when another automation calls it with a core.sub_flow node. The caller's items arrive as the first items.",
  params: [p.list("expects", "Optional note of the fields callers should pass, for documentation.", p.str("field", "A field name"), { default: [] })],
  inputs: 0,
  isTrigger: true,
  outputs: () => ["main"],
  async execute(ctx) {
    return { outputs: { main: passThrough(ctx.items, {}) } };
  },
};

export const errorTrigger: NodeTypeDef = {
  type: "trigger.error",
  label: "When an automation fails",
  category: "trigger",
  description:
    "Starts this automation when another automation that names it as its error automation fails. The first item has automation (id, name), runId, node, message and failedAt.",
  params: [],
  inputs: 0,
  isTrigger: true,
  outputs: () => ["main"],
  async execute(ctx) {
    return { outputs: { main: passThrough(ctx.items, { automation: {}, runId: null, node: null, message: "" }) } };
  },
};

export const TRIGGER_NODES: NodeTypeDef[] = [manualTrigger, scheduleTrigger, webhookTrigger, subFlowTrigger, errorTrigger];
