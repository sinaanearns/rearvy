import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { hasProAccess } from "@/lib/plans";
import { createServerLogger } from "@/lib/server-logger";
import { emptyCounters, executeFlow, type EngineCheckpoint } from "./engine";
import { previewItems, truncate } from "./json";
import { FLOW_LIMITS, limitsForPlan } from "./limits";
import { createNotifyGateway } from "./notify";
import { nodeRegistry } from "./nodes";
import type { ResumeInput } from "./node-types";
import type { NodeRegistry } from "./registry";
import { nextScheduleRun, type ScheduleParams } from "./schedule";
import { createFlowServices, type ServiceContext } from "./services";
import type { FlowServices, SubFlowGateway } from "./services-types";
import {
  claimRun,
  countActiveRuns,
  createRunIfAbsent,
  deleteRunCascade,
  getFlow,
  getFlowById,
  getRun,
  getRunDoc,
  listRunsByStatus,
  loadOutputs,
  findDueFlows,
  patchFlow,
  reserveRunQuota,
  saveStep,
  shortHash,
  updateRun,
} from "./store";
import { earliestRun, errorItems, pickTrigger } from "./triggers";
import {
  FlowError,
  type FlowDefinition,
  type FlowItem,
  type FlowRecord,
  type FlowRunMode,
  type FlowRunRecord,
  type FlowRunStatus,
  type PendingWait,
} from "./types";

const log = createServerLogger("FlowRunner");

export type RunnerOptions = {
  db: Firestore;
  registry?: NodeRegistry;
  createServices?: (context: ServiceContext) => FlowServices;
  now?: () => Date;
  workerId?: string;
  isPro?: (db: Firestore, userId: string) => Promise<boolean>;
  /** Replaced in tests; production posts to the owner's chat. */
  notify?: (db: Firestore, userId: string) => Pick<FlowServices["notify"], "send">;
};

export type StartInput = {
  flow: FlowRecord;
  mode: FlowRunMode;
  triggerNode?: string | null;
  items?: FlowItem[];
  originChatId?: string | null;
  parent?: { runId: string; depth: number } | null;
  /** A stable id makes a start idempotent (schedule slots, webhook idempotency keys). */
  runId?: string;
  budgetMs?: number;
  /** Create the run and leave it for the scheduler to execute. */
  deferred?: boolean;
  dryRun?: boolean;
  skipQuota?: boolean;
  /** Send chat notices for approvals and failures. Chat-driven runs report in-line instead. */
  notify?: boolean;
  /** Run this definition instead of the saved one, e.g. to test unsaved edits. */
  definition?: FlowDefinition;
};

export type RunOutcome = {
  run: FlowRunRecord;
  resultItems: FlowItem[];
  resultNodes: string[];
  created: boolean;
};

const TERMINAL: FlowRunStatus[] = ["success", "failed", "canceled"];

async function defaultIsPro(db: Firestore, userId: string) {
  try {
    const profile = await db.collection(COLLECTIONS.PROFILES).doc(userId).get();
    return hasProAccess(profile.data()?.plan);
  } catch {
    return false;
  }
}

function earliestWake(waiting: PendingWait[]): string | null {
  const times = waiting.map((w) => (w.kind === "wait" ? w.resume_at : w.expires_at)).filter((t): t is string => Boolean(t));
  return times.length > 0 ? times.sort()[0] : null;
}

export class FlowRunner {
  private readonly db: Firestore;
  private readonly registry: NodeRegistry;
  private readonly workerId: string;

  constructor(private readonly options: RunnerOptions) {
    this.db = options.db;
    this.registry = options.registry ?? nodeRegistry;
    this.workerId = options.workerId ?? `worker_${randomUUID().slice(0, 8)}`;
  }

  private now() {
    return this.options.now ? this.options.now() : new Date();
  }

  private services(context: ServiceContext): FlowServices {
    return (this.options.createServices ?? createFlowServices)(context);
  }

  private notifier(userId: string) {
    return this.options.notify ? this.options.notify(this.db, userId) : createNotifyGateway(this.db, userId);
  }

  // ----------------------------------------------------------------- start

  async start(input: StartInput): Promise<RunOutcome> {
    const { flow } = input;
    if (flow.status === "archived") throw new FlowError("validation", "That automation is archived.");
    const definition = input.definition ?? flow.definition;
    const trigger = pickTrigger(definition, input.mode, input.triggerNode);
    if (!trigger) {
      throw new FlowError("validation", input.mode === "sub_flow" ? "That automation has no trigger.sub_flow node, so other automations cannot call it." : "That automation has no trigger to start from.");
    }
    const dryRun = input.dryRun === true || input.mode === "test";
    const now = this.now();

    if (input.runId) {
      const existing = await getRunDoc(this.db, input.runId);
      if (existing) return { run: existing.run, resultItems: [], resultNodes: [], created: false };
    }
    if (!input.skipQuota) {
      const pro = await (this.options.isPro ?? defaultIsPro)(this.db, flow.user_id);
      await reserveRunQuota(this.db, flow.user_id, limitsForPlan(pro).runsPerDay, now);
    }
    if (definition.settings.concurrency === "skip" && (input.mode === "schedule" || input.mode === "webhook")) {
      if ((await countActiveRuns(this.db, flow.id)) > 0) {
        throw new FlowError("limit", "A run of this automation is already in progress, and it is set to skip overlapping runs.");
      }
    }

    const id = input.runId ?? this.db.collection(COLLECTIONS.FLOW_RUNS).doc().id;
    const iso = now.toISOString();
    const run: FlowRunRecord = {
      id,
      user_id: flow.user_id,
      flow_id: flow.id,
      flow_name: flow.name,
      flow_version: flow.version,
      mode: input.mode,
      status: "queued",
      trigger_node: trigger.name,
      parent_run_id: input.parent?.runId ?? null,
      depth: input.parent?.depth ?? 0,
      nodes: {},
      waiting: [],
      counters: emptyCounters(),
      error: null,
      result_preview: null,
      lease_owner: null,
      lease_expires_at: null,
      resume_at: null,
      created_at: iso,
      started_at: null,
      finished_at: null,
      updated_at: iso,
    };
    const created = await createRunIfAbsent(this.db, run, {
      definition,
      triggerItems: input.items ?? [],
      decisions: {},
      dryRun,
      originChatId: input.originChatId ?? flow.origin_chat_id,
    });
    if (!created) {
      const existing = await getRunDoc(this.db, id);
      return { run: existing?.run ?? run, resultItems: [], resultNodes: [], created: false };
    }
    if (input.deferred) return { run, resultItems: [], resultNodes: [], created: true };
    const outcome = await this.execute(id, { budgetMs: input.budgetMs, notify: input.notify });
    return { ...outcome, created: true };
  }

  // --------------------------------------------------------------- execute

  private collectResumes(run: FlowRunRecord, decisions: Record<string, ResumeInput>, nowText: string): Record<string, ResumeInput> {
    const resumes: Record<string, ResumeInput> = {};
    for (const wait of run.waiting) {
      if (wait.kind === "wait") {
        if (wait.resume_at && wait.resume_at <= nowText) resumes[wait.node] = { kind: "wait" };
        continue;
      }
      const decision = decisions[wait.node];
      if (decision && decision.kind === "approval") {
        resumes[wait.node] = { ...decision, expectedDigest: wait.digest };
      } else if (wait.expires_at && wait.expires_at <= nowText) {
        resumes[wait.node] = { kind: "approval", decision: "expired", note: null, decidedAt: nowText, expectedDigest: wait.digest };
      }
    }
    return resumes;
  }

  async execute(runId: string, options: { budgetMs?: number; notify?: boolean } = {}): Promise<RunOutcome> {
    const now = this.now();
    const claimed = await claimRun(this.db, runId, this.workerId, now);
    if (!claimed) {
      const found = await getRunDoc(this.db, runId);
      if (!found) throw new FlowError("validation", "That run no longer exists.");
      return { run: found.run, resultItems: [], resultNodes: [], created: false };
    }
    const { run, extras } = claimed;
    const dryRun = extras.dryRun;
    const definition = extras.definition;
    const budgetMs = Math.min(options.budgetMs ?? FLOW_LIMITS.invocationBudgetMs, FLOW_LIMITS.invocationBudgetMs * 3);
    const shouldNotify = options.notify ?? (run.mode === "schedule" || run.mode === "webhook");

    if (!definition) {
      return this.failRun(run, "The run's automation definition is missing.", null, dryRun);
    }

    try {
      const services = this.services({
        db: this.db,
        userId: run.user_id,
        flowId: run.flow_id,
        originChatId: extras.originChatId,
        subFlows: this.subFlowGateway(run),
      });
      const [outputs, variables] = await Promise.all([
        loadOutputs(this.db, runId),
        services.state.variables().catch(() => ({} as Record<string, unknown>)),
      ]);
      const nowText = now.toISOString();
      const resumes = this.collectResumes(run, extras.decisions, nowText);
      const previousWaiting = new Set(run.waiting.map((w) => w.node));
      const checkpoint: EngineCheckpoint = { nodes: run.nodes, outputs, waiting: run.waiting, counters: run.counters };
      const startedAt = run.started_at ?? nowText;

      const result = await executeFlow({
        definition,
        registry: this.registry,
        services,
        run: {
          id: run.id,
          flowId: run.flow_id,
          flowName: run.flow_name,
          userId: run.user_id,
          mode: run.mode,
          dryRun,
          depth: run.depth,
          triggerNode: run.trigger_node,
          timezone: definition.settings.timezone,
          originChatId: extras.originChatId,
          parentRunId: run.parent_run_id,
          startedAt,
        },
        triggerNode: run.trigger_node,
        triggerItems: extras.triggerItems,
        checkpoint,
        resumes,
        // Budgets measure real elapsed time inside this invocation; the injectable
        // clock is only for schedule, wait and lease decisions.
        deadline: Date.now() + budgetMs,
        runDeadline: Date.now() + definition.settings.maxRunSeconds * 1000,
        variables,
        hooks: {
          onNodeSettled: async (name, summary, nodeOutputs, cp) => {
            if (nodeOutputs && (summary.status === "success" || summary.status === "disabled")) {
              await saveStep(this.db, { runId, userId: run.user_id, node: name, outputs: nodeOutputs });
            }
            await updateRun(this.db, runId, (current) =>
              current.status === "canceled"
                ? null
                : {
                    run: {
                      ...current,
                      status: "running",
                      nodes: cp.nodes,
                      waiting: cp.waiting,
                      counters: cp.counters,
                      lease_expires_at: new Date(this.now().getTime() + FLOW_LIMITS.leaseMs).toISOString(),
                      started_at: startedAt,
                    },
                  }
            );
          },
          shouldStop: async () => {
            const snapshot = await this.db.collection(COLLECTIONS.FLOW_RUNS).doc(runId).get();
            return snapshot.data()?.status === "canceled";
          },
        },
      });

      let status: FlowRunStatus;
      let resumeAt: string | null = null;
      switch (result.status) {
        case "success": status = "success"; break;
        case "failed": status = "failed"; break;
        case "canceled": status = "canceled"; break;
        case "budget": status = "queued"; resumeAt = nowText; break;
        default: status = "waiting"; resumeAt = earliestWake(result.checkpoint.waiting);
      }
      const finishedAt = TERMINAL.includes(status) ? nowText : null;
      const final = await updateRun(this.db, runId, (current, ex) => {
        const next: FlowRunRecord = {
          ...current,
          status: current.status === "canceled" ? "canceled" : status,
          nodes: result.checkpoint.nodes,
          waiting: result.checkpoint.waiting,
          counters: result.checkpoint.counters,
          error: result.error ? { node: result.error.node, message: truncate(result.error.message, 500) } : null,
          result_preview: previewItems(result.resultItems, 5),
          lease_owner: null,
          lease_expires_at: null,
          resume_at: current.status === "canceled" ? null : resumeAt,
          started_at: startedAt,
          finished_at: current.status === "canceled" ? nowText : finishedAt,
        };
        const remaining = Object.fromEntries(Object.entries(ex.decisions).filter(([node]) => !(node in resumes)));
        return { run: next, decisions: remaining };
      });
      const finalRun = final ?? run;

      if (!dryRun) {
        await this.afterRun(finalRun, definition, {
          notify: shouldNotify,
          newWaits: finalRun.waiting.filter((w) => w.kind === "approval" && !previousWaiting.has(w.node)),
        });
      }
      return { run: finalRun, resultItems: result.resultItems, resultNodes: result.resultNodes, created: false };
    } catch (error) {
      log.error(`Run ${runId} crashed:`, error);
      const message = error instanceof Error ? error.message : "Unexpected error";
      return this.failRun(run, `Internal error: ${truncate(message, 200)}`, definition, dryRun);
    }
  }

  private async failRun(run: FlowRunRecord, message: string, definition: FlowDefinition | null, dryRun: boolean): Promise<RunOutcome> {
    const final = await updateRun(this.db, run.id, (current) => ({
      run: {
        ...current,
        status: "failed",
        error: { node: null, message },
        lease_owner: null,
        lease_expires_at: null,
        resume_at: null,
        finished_at: this.now().toISOString(),
      },
    }));
    const finalRun = final ?? { ...run, status: "failed" as const, error: { node: null, message } };
    if (!dryRun) {
      await this.afterRun(finalRun, definition, { notify: finalRun.mode === "schedule" || finalRun.mode === "webhook", newWaits: [] }).catch(() => undefined);
    }
    return { run: finalRun, resultItems: [], resultNodes: [], created: false };
  }

  // ----------------------------------------------------------- after a run

  private async afterRun(
    run: FlowRunRecord,
    definition: FlowDefinition | null,
    options: { notify: boolean; newWaits: PendingWait[] }
  ) {
    try {
      const notifier = this.notifier(run.user_id);
      const flow = await getFlowById(this.db, run.flow_id);
      const chatId = flow?.origin_chat_id ?? null;

      if (options.notify) {
        for (const wait of options.newWaits) {
          const preview = JSON.stringify((wait.preview as { items?: unknown } | null)?.items ?? [], null, 2).slice(0, 1500);
          await notifier.send({
            runId: run.id,
            flowId: run.flow_id,
            flowName: run.flow_name,
            nodeName: wait.node,
            title: `Approval needed: ${run.flow_name}`,
            message:
              `${wait.prompt ?? "An automation step is waiting for your decision."}\n\n` +
              `\`\`\`json\n${preview}\n\`\`\`\n\n` +
              `Reply "approve" or "reject" and I will pass your decision on (run ${run.id}, step "${wait.node}"). It expires ${wait.expires_at ?? "in 7 days"}.`,
            severity: "warning",
            dedupeKey: `${run.id}:approval:${wait.node}`,
            chatId,
          });
        }
      }

      if (!TERMINAL.includes(run.status) || run.mode === "sub_flow") return;

      const failed = run.status === "failed";
      let paused = false;
      if (flow) {
        await patchFlow(this.db, run.flow_id, (f) => {
          const consecutive = failed ? f.consecutive_failures + 1 : run.status === "success" ? 0 : f.consecutive_failures;
          const next: FlowRecord = {
            ...f,
            last_run_at: run.finished_at ?? this.now().toISOString(),
            last_run_status: run.status,
            run_count: f.run_count + 1,
            consecutive_failures: consecutive,
          };
          if (failed && consecutive >= FLOW_LIMITS.autoPauseAfterFailures && f.status === "active" && (run.mode === "schedule" || run.mode === "webhook")) {
            next.status = "paused";
            next.next_run_at = null;
            paused = true;
          }
          return next;
        });
      }

      if (failed) {
        if (options.notify && definition?.settings.notifyOnFailure !== false) {
          await notifier.send({
            runId: run.id,
            flowId: run.flow_id,
            flowName: run.flow_name,
            nodeName: run.error?.node ?? "run",
            title: `Automation failed: ${run.flow_name}`,
            message:
              `${run.error?.node ? `Step "${run.error.node}" failed: ` : ""}${run.error?.message ?? "The run failed."}\n\n` +
              `${paused ? `It has failed ${FLOW_LIMITS.autoPauseAfterFailures} times in a row, so I paused it. ` : ""}` +
              `Ask me to look at run ${run.id} and I can retry it from the failed step.`,
            severity: "warning",
            dedupeKey: `${run.id}:failed`,
            chatId,
          });
        }
        const errorFlowId = definition?.settings.errorFlowId;
        if (errorFlowId && run.mode !== "error" && flow) {
          const errorFlow = await getFlow(this.db, run.user_id, errorFlowId);
          if (errorFlow && errorFlow.status !== "archived" && pickTrigger(errorFlow.definition, "error")) {
            await this.start({
              flow: errorFlow,
              mode: "error",
              items: errorItems({
                flowId: run.flow_id,
                flowName: run.flow_name,
                runId: run.id,
                node: run.error?.node ?? null,
                message: run.error?.message ?? "",
                failedAt: run.finished_at ?? this.now().toISOString(),
              }),
              parent: { runId: run.id, depth: 1 },
              skipQuota: true,
              notify: false,
              budgetMs: 15_000,
              runId: `err_${shortHash(run.id, errorFlowId)}`,
            });
          }
        }
      }
    } catch (error) {
      log.warn("Post-run handling failed:", error);
    }
  }

  // ------------------------------------------------------------- sub-flows

  private subFlowGateway(parent: FlowRunRecord): SubFlowGateway {
    return {
      run: async ({ flowId, items, depth, parentRunId, dryRun }) => {
        const child = await getFlow(this.db, parent.user_id, flowId);
        if (!child || child.status === "archived") {
          return { status: "failed", runId: "", items: [], error: `There is no automation with id '${flowId}'.` };
        }
        if (!pickTrigger(child.definition, "sub_flow")) {
          return { status: "failed", runId: "", items: [], error: `'${child.name}' has no trigger.sub_flow node.` };
        }
        const outcome = await this.start({
          flow: child,
          mode: "sub_flow",
          items,
          parent: { runId: parentRunId, depth },
          dryRun,
          skipQuota: true,
          notify: false,
          budgetMs: 20_000,
        });
        if (outcome.run.status === "waiting" || outcome.run.status === "queued") {
          await this.cancel(parent.user_id, outcome.run.id).catch(() => undefined);
        }
        return {
          status: outcome.run.status,
          runId: outcome.run.id,
          items: outcome.resultItems,
          error: outcome.run.error?.message ?? (outcome.run.status === "waiting" ? "it paused for approval or a wait" : null),
        };
      },
    };
  }

  // -------------------------------------------------------------- decisions

  async decideApproval(input: {
    userId: string;
    runId: string;
    node: string;
    decision: "approved" | "rejected";
    note?: string | null;
    budgetMs?: number;
  }): Promise<RunOutcome> {
    const found = await getRun(this.db, input.userId, input.runId);
    if (!found) throw new FlowError("validation", "There is no such run.");
    const wait = found.run.waiting.find((w) => w.kind === "approval" && w.node === input.node);
    if (found.run.status !== "waiting" || !wait) {
      throw new FlowError("validation", `Run ${input.runId} is not waiting for a decision at '${input.node}'${found.run.status === "waiting" ? "" : ` (it is ${found.run.status})`}.`);
    }
    if (wait.expires_at && wait.expires_at <= this.now().toISOString()) {
      // An expired request is treated as rejected the next time the run is processed.
      return this.execute(input.runId, { budgetMs: input.budgetMs, notify: false });
    }
    const decidedAt = this.now().toISOString();
    await updateRun(this.db, input.runId, (current, ex) => {
      if (current.status !== "waiting") return null;
      return {
        run: { ...current, status: "queued", resume_at: decidedAt },
        decisions: {
          ...ex.decisions,
          [input.node]: { kind: "approval", decision: input.decision, note: input.note ? truncate(input.note, 500) : null, decidedAt, expectedDigest: wait.digest },
        },
      };
    });
    return this.execute(input.runId, { budgetMs: input.budgetMs, notify: false });
  }

  async cancel(userId: string, runId: string): Promise<FlowRunRecord | null> {
    const found = await getRun(this.db, userId, runId);
    if (!found) return null;
    if (TERMINAL.includes(found.run.status)) return found.run;
    return updateRun(this.db, runId, (current) =>
      TERMINAL.includes(current.status)
        ? null
        : { run: { ...current, status: "canceled", finished_at: this.now().toISOString(), resume_at: null, lease_owner: null, lease_expires_at: null } }
    );
  }

  /** Starts a new run that reuses every step a failed run already finished. */
  async retry(input: { userId: string; runId: string; budgetMs?: number }): Promise<RunOutcome> {
    const found = await getRun(this.db, input.userId, input.runId);
    if (!found) throw new FlowError("validation", "There is no such run.");
    if (found.run.status !== "failed") throw new FlowError("validation", `Only a failed run can be retried (this one is ${found.run.status}).`);
    if (!found.extras.definition) throw new FlowError("validation", "That run's definition is no longer available.");
    const flow = await getFlow(this.db, input.userId, found.run.flow_id);
    if (!flow) throw new FlowError("validation", "The automation for that run no longer exists.");

    const now = this.now();
    const id = this.db.collection(COLLECTIONS.FLOW_RUNS).doc().id;
    const iso = now.toISOString();
    const outputs = await loadOutputs(this.db, input.runId);
    for (const [node, ports] of Object.entries(outputs)) {
      await saveStep(this.db, { runId: id, userId: input.userId, node, outputs: ports });
    }
    const retry: FlowRunRecord = {
      ...found.run,
      id,
      mode: "retry",
      status: "queued",
      parent_run_id: found.run.id,
      counters: emptyCounters(),
      error: null,
      waiting: [],
      lease_owner: null,
      lease_expires_at: null,
      resume_at: null,
      created_at: iso,
      started_at: null,
      finished_at: null,
      updated_at: iso,
    };
    await createRunIfAbsent(this.db, retry, {
      definition: found.extras.definition,
      triggerItems: found.extras.triggerItems,
      decisions: {},
      dryRun: found.extras.dryRun,
      originChatId: found.extras.originChatId,
    });
    return this.execute(id, { budgetMs: input.budgetMs, notify: false });
  }

  // ------------------------------------------------------------ scheduling

  /** Starts a run for every schedule trigger that has come due, exactly once per slot. */
  async scanSchedules(options: { limit?: number } = {}): Promise<{ due: number; started: number; skipped: number }> {
    const now = this.now();
    const nowText = now.toISOString();
    const due = await findDueFlows(this.db, nowText, options.limit ?? 25);
    let started = 0;
    let skipped = 0;
    for (const flow of due) {
      for (const [nodeName, state] of Object.entries(flow.schedule_state)) {
        if (state.next_run_at > nowText) continue;
        const node = flow.definition.nodes.find((n) => n.name === nodeName && n.type === "trigger.schedule");
        const slot = state.next_run_at;
        if (node) {
          try {
            const outcome = await this.start({
              flow,
              mode: "schedule",
              triggerNode: nodeName,
              runId: `sched_${shortHash(flow.id, nodeName, slot)}`,
              deferred: true,
              items: [{ json: { timestamp: slot, scheduledFor: slot } }],
            });
            if (outcome.created) started += 1;
          } catch (error) {
            skipped += 1;
            log.warn(`Skipped a scheduled run of ${flow.id}:`, error instanceof Error ? error.message : error);
            if (error instanceof FlowError && error.code === "limit" && /allowance|used all/.test(error.message)) {
              await this.notifier(flow.user_id)
                .send({
                  runId: `sched_${shortHash(flow.id, nodeName, slot)}`,
                  flowId: flow.id,
                  flowName: flow.name,
                  nodeName,
                  title: `Automation skipped: ${flow.name}`,
                  message: error.message,
                  severity: "warning",
                  dedupeKey: `${flow.id}:quota:${nowText.slice(0, 10)}`,
                  chatId: flow.origin_chat_id,
                })
                .catch(() => undefined);
            }
          }
        }
        // Whatever happened, move on: missed slots are not replayed.
        await patchFlow(this.db, flow.id, (f) => {
          const current = f.schedule_state[nodeName];
          if (!current || current.next_run_at !== slot) return null;
          const params = f.definition.nodes.find((n) => n.name === nodeName)?.parameters as unknown as ScheduleParams | undefined;
          if (!params) {
            delete f.schedule_state[nodeName];
          } else {
            f.schedule_state[nodeName] = { next_run_at: nextScheduleRun(params, f.definition.settings.timezone, this.now()), last_slot: slot };
          }
          return { ...f, next_run_at: earliestRun(f.schedule_state) };
        });
      }
    }
    return { due: due.length, started, skipped };
  }

  /** Continues queued runs, waits that have elapsed, and runs whose worker died. */
  async sweep(options: { limit?: number; deadlineMs?: number } = {}): Promise<{ resumed: number; recovered: number }> {
    const limit = options.limit ?? 25;
    const deadline = Date.now() + (options.deadlineMs ?? 45_000);
    const nowText = this.now().toISOString();
    let resumed = 0;
    let recovered = 0;

    const due: FlowRunRecord[] = [];
    for (const run of await listRunsByStatus(this.db, "queued", limit)) {
      if (!run.resume_at || run.resume_at <= nowText) due.push(run);
    }
    for (const run of await listRunsByStatus(this.db, "waiting", limit * 2)) {
      if (run.resume_at && run.resume_at <= nowText) due.push(run);
    }
    for (const run of await listRunsByStatus(this.db, "running", limit)) {
      if (!run.lease_expires_at || run.lease_expires_at < nowText) {
        due.push(run);
        recovered += 1;
      }
    }
    for (const run of due.slice(0, limit)) {
      const remaining = deadline - Date.now();
      if (remaining < 3_000) break;
      try {
        await this.execute(run.id, { budgetMs: Math.min(remaining - 1_000, FLOW_LIMITS.invocationBudgetMs) });
        resumed += 1;
      } catch (error) {
        log.warn(`Could not continue run ${run.id}:`, error);
      }
    }
    return { resumed, recovered };
  }

  /** Removes history older than the retention window. */
  async prune(options: { limit?: number } = {}): Promise<number> {
    const cutoff = new Date(this.now().getTime() - FLOW_LIMITS.keepRunDays * 86_400_000).toISOString();
    const snapshot = await this.db.collection(COLLECTIONS.FLOW_RUNS).where("created_at", "<=", cutoff).limit(options.limit ?? 20).get();
    let removed = 0;
    for (const doc of snapshot.docs as Array<{ id: string; data: () => Record<string, unknown> }>) {
      const status = doc.data().status;
      if (status === "queued" || status === "running" || status === "waiting") continue;
      await deleteRunCascade(this.db, doc.id);
      removed += 1;
    }
    return removed;
  }
}
