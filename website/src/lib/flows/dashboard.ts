import { flowSummary, type AutomationContext } from "./api";
import { readEditorView, runLineForPage } from "./editor";
import { listFlows, listRuns } from "./store";
import { TEMPLATES } from "./templates";
import { RUN_HISTORY_DAYS } from "./run-history";

/**
 * Read model for the Automations page: the owner's automations, their recent
 * runs and a per-day run histogram, plus the template gallery. Everything is
 * scoped to `ctx.userId`; nothing here changes state.
 */

const MAX_RUNS = 400;

export async function automationsDashboard(ctx: AutomationContext, now = new Date()) {
  const cutoff = new Date(now.getTime() - RUN_HISTORY_DAYS * 86_400_000).toISOString();
  const [flows, runs] = await Promise.all([
    listFlows(ctx.db, ctx.userId, {}),
    listRuns(ctx.db, ctx.userId, { limit: MAX_RUNS }),
  ]);
  const recent = runs.filter((run) => run.created_at >= cutoff);
  return {
    automations: flows.map((flow) => {
      const view = readEditorView(flow.definition);
      return { ...flowSummary(flow), kind: view.kind, schedule: view.schedule };
    }),
    /** Every run in the window, for the per-day chart; the browser buckets them by its own calendar day. */
    activity: recent.map((run) => ({ at: run.created_at, failed: run.status === "failed", succeeded: run.status === "success" })),
    runCount: recent.length,
    runs: recent.slice(0, 100).map(runLineForPage),
    templates: TEMPLATES.map((t) => ({ id: t.id, name: t.name, summary: t.summary, requires: t.requires, tags: t.build(Object.fromEntries(t.inputs.map((i) => [i.name, i.default]))).tags })),
  };
}

export type AutomationsDashboard = Awaited<ReturnType<typeof automationsDashboard>>;
