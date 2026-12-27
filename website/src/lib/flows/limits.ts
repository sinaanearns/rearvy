/**
 * Hard ceilings for automations. They bound cost, memory and the blast radius
 * of a mistaken or hostile definition, and they are enforced by the engine and
 * the store rather than trusted from a definition's own settings.
 */

export const FLOW_LIMITS = Object.freeze({
  /** Definition shape. */
  maxNodes: 60,
  maxConnections: 150,
  maxNameLength: 80,
  maxParameterBytes: 64 * 1024,
  maxDefinitionBytes: 400 * 1024,
  maxNotesLength: 500,

  /** Data flowing through a run. */
  maxItemsPerNode: 1_000,
  maxItemBytes: 128 * 1024,
  maxNodeOutputBytes: 400 * 1024,
  maxRunDataBytes: 6 * 1024 * 1024,

  /** Work done by a single run. */
  maxNodeExecutions: 400,
  maxHttpCalls: 60,
  maxToolCalls: 60,
  maxAiCalls: 12,
  maxNotifications: 10,
  maxTableWrites: 500,
  maxSubFlowDepth: 3,
  maxRetries: 5,
  maxRetryWaitMs: 10_000,

  /** Time. */
  defaultNodeTimeoutMs: 60_000,
  maxNodeTimeoutMs: 120_000,
  /** How long one worker invocation may keep executing before it checkpoints. */
  invocationBudgetMs: 40_000,
  /** Chat-driven runs answer in-line, so they checkpoint sooner. */
  chatInvocationBudgetMs: 25_000,
  maxWaitMs: 7 * 24 * 60 * 60 * 1000,
  approvalTtlMs: 7 * 24 * 60 * 60 * 1000,
  defaultMaxRunSeconds: 15 * 60,
  maxMaxRunSeconds: 24 * 60 * 60,
  leaseMs: 5 * 60 * 1000,

  /** HTTP. */
  maxHttpResponseBytes: 2 * 1024 * 1024,
  maxHttpRedirects: 5,
  maxHttpPages: 20,

  /** Expressions. */
  maxExpressionLength: 4_000,
  maxExpressionSteps: 30_000,
  maxExpressionDepth: 48,
  maxStringBytes: 1024 * 1024,

  /** Storage. */
  maxTablesPerUser: 20,
  maxRowsPerTable: 5_000,
  maxRowBytes: 32 * 1024,
  maxVariableBytes: 64 * 1024,
  maxSeenKeys: 5_000,

  /** Per-account caps. */
  free: Object.freeze({ activeFlows: 3, totalFlows: 10, runsPerDay: 100, minScheduleMinutes: 15 }),
  pro: Object.freeze({ activeFlows: 30, totalFlows: 100, runsPerDay: 2_000, minScheduleMinutes: 5 }),

  /** History. */
  keepRunsPerFlow: 200,
  keepRunDays: 30,
  autoPauseAfterFailures: 5,
});

export type FlowPlanLimits = (typeof FLOW_LIMITS)["free"] | (typeof FLOW_LIMITS)["pro"];

export function limitsForPlan(isPro: boolean): FlowPlanLimits {
  return isPro ? FLOW_LIMITS.pro : FLOW_LIMITS.free;
}
