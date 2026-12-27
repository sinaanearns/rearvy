"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/components/auth-provider";
import {
  WorkflowExecutionMonitor,
  type WorkflowExecutionMonitorProps,
  type WorkflowResearchClaim,
  type WorkflowResearchSource,
  type WorkflowStep,
} from "./workflow-execution-monitor";

type WorkflowStatus = WorkflowExecutionMonitorProps["status"];
type ExecutionKind = "connector" | "native";

interface ConnectorWorkflowView {
  executionId: string;
  executionKind: ExecutionKind;
  prompt: string;
  status: WorkflowStatus;
  steps: WorkflowStep[];
  capabilitiesUsed: string[];
  connectorIdsUsed: string[];
  researchSources: WorkflowResearchSource[];
  researchClaims: WorkflowResearchClaim[];
  needsApproval: boolean;
  resumeAvailable: boolean;
  summary: string;
  assumptions: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function readStringArray(value: unknown) {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function normalizeResearchSource(value: unknown, index: number): WorkflowResearchSource | null {
  if (!isRecord(value)) return null;

  const url = readString(value.url).trim();
  if (!/^https?:\/\//i.test(url)) return null;

  const kind =
    value.kind === "page" || value.kind === "search_result"
      ? value.kind
      : undefined;
  const rank =
    typeof value.rank === "number" && Number.isFinite(value.rank)
      ? value.rank
      : null;
  const source = readString(value.source).trim();
  const snippet = readString(value.snippet).trim();
  const contentExcerpt = readString(value.contentExcerpt ?? value.content_excerpt).trim();
  const query = readString(value.query).trim();
  const observedAt = readString(value.observedAt ?? value.observed_at).trim();
  const fetchedAt = readString(value.fetchedAt ?? value.fetched_at).trim();
  const fetchMethod = readString(value.fetchMethod ?? value.fetch_method).trim();

  return {
    id: readString(value.id, `${url}:${index}`),
    title: readString(value.title, url).trim() || url,
    url,
    source: source || undefined,
    snippet: snippet || undefined,
    contentExcerpt: contentExcerpt || undefined,
    query: query || undefined,
    kind,
    rank,
    observedAt: observedAt || undefined,
    fetchedAt: fetchedAt || undefined,
    fetchMethod: fetchMethod || undefined,
  };
}

function normalizeResearchSources(value: unknown): WorkflowResearchSource[] {
  return Array.isArray(value)
    ? value.flatMap((entry, index) => {
        const normalized = normalizeResearchSource(entry, index);
        return normalized ? [normalized] : [];
      })
    : [];
}

function normalizeResearchClaims(value: unknown): WorkflowResearchClaim[] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((entry, index) => {
    if (!isRecord(entry)) return [];
    const claim = readString(entry.claim).trim();
    if (!claim) return [];
    const support =
      entry.support === "supported" ||
      entry.support === "conflicting" ||
      entry.support === "insufficient"
        ? entry.support
        : "insufficient";
    const rawSourceIds = entry.source_ids ?? entry.sourceIds;
    const sourceIds = Array.isArray(rawSourceIds)
      ? rawSourceIds.filter(
          (sourceId): sourceId is string => typeof sourceId === "string" && sourceId.trim().length > 0,
        )
      : [];
    return [{
      id: readString(entry.id, `claim_${index + 1}`),
      claim,
      sourceIds: [...new Set(sourceIds.map((sourceId) => sourceId.trim()))].slice(0, 6),
      support,
    }];
  });
}

function inferWorkflowStatus(execution: Record<string, unknown>): WorkflowStatus {
  const explicit = execution.status;
  if (typeof explicit === "string") {
    const statuses: WorkflowStatus[] = [
      "planning",
      "executing",
      "waiting",
      "completed",
      "partially_completed",
      "failed",
      "retrying",
      "canceled",
    ];
    if (statuses.includes(explicit as WorkflowStatus)) {
      return explicit as WorkflowStatus;
    }
  }

  if (execution.needsApproval === true) return "waiting";
  const steps = Array.isArray(execution.steps) ? execution.steps : [];
  if (steps.some((step) => isRecord(step) && ["failed", "blocked"].includes(readString(step.status)))) {
    return "failed";
  }
  if (steps.length > 0 && steps.every((step) => isRecord(step) && ["succeeded", "done"].includes(readString(step.status)))) {
    return "completed";
  }
  return "executing";
}

function readStepStatus(value: unknown): WorkflowStep["status"] {
  const statuses: WorkflowStep["status"][] = [
    "pending",
    "running",
    "succeeded",
    "failed",
    "skipped",
    "blocked",
    "awaiting_approval",
    "awaiting_connection",
    "awaiting_input",
  ];
  return statuses.includes(value as WorkflowStep["status"])
    ? (value as WorkflowStep["status"])
    : "pending";
}

function normalizeStep(value: unknown, index: number): WorkflowStep | null {
  if (!isRecord(value)) return null;
  const id = readString(value.id, `step_${index + 1}`);
  const rawOutput = isRecord(value.output)
    ? value.output
    : isRecord(value.result)
      ? value.result
      : undefined;

  return {
    id,
    name: readString(value.name, id),
    capability: readString(value.capability, "connected_app"),
    connector_name: readString(value.connector_name || value.connectorName) || undefined,
    operation_name: readString(value.operation_name || value.operationName) || undefined,
    mcp_server_name: readString(value.mcp_server_name) || undefined,
    status: readStepStatus(value.status),
    input: isRecord(value.input) ? value.input : undefined,
    output: rawOutput,
    error: readString(value.error) || undefined,
  };
}

function parseWorkflowOutput(output: unknown): ConnectorWorkflowView | null {
  const root = isRecord(output) ? output : null;
  const execution = root && isRecord(root.execution) ? root.execution : root;
  if (!execution) return null;

  const executionId = readString(execution.executionId || execution.execution_id);
  if (!executionId || !Array.isArray(execution.steps)) return null;

  return {
    executionId,
    executionKind: execution.executionKind === "native" ? "native" : "connector",
    prompt: readString(execution.goal || execution.prompt, "Connected app workflow"),
    status: inferWorkflowStatus(execution),
    steps: execution.steps.flatMap((step, index) => {
      const normalized = normalizeStep(step, index);
      return normalized ? [normalized] : [];
    }),
    capabilitiesUsed: readStringArray(execution.capabilitiesUsed || execution.capabilities_used),
    connectorIdsUsed: readStringArray(execution.connectorIdsUsed || execution.connector_ids_used),
    researchSources: normalizeResearchSources(
      execution.researchSources ?? execution.research_sources,
    ),
    researchClaims: normalizeResearchClaims(
      execution.researchClaims ?? execution.research_claims,
    ),
    needsApproval: execution.needsApproval === true || execution.needs_approval === true,
    resumeAvailable:
      execution.resumeAvailable === true || execution.resume_available === true,
    summary: readString(execution.summary, "Workflow planned."),
    assumptions: readStringArray(execution.assumptions),
  };
}

export function ConnectorWorkflowCard({ output }: { output: unknown }) {
  const { user } = useAuth();
  const parsedWorkflow = useMemo(() => parseWorkflowOutput(output), [output]);
  const [updatedWorkflow, setUpdatedWorkflow] = useState<ConnectorWorkflowView | null>(null);
  const [approvingStepId, setApprovingStepId] = useState<string | null>(null);
  const workflow = updatedWorkflow ?? parsedWorkflow;

  if (!workflow) return null;

  const approveStep = async (stepId: string) => {
    if (!user) {
      toast.error("Sign in again before approving this action.");
      return;
    }

    setApprovingStepId(stepId);
    try {
      const token = await user.getIdToken();
      const response = await fetch(
        workflow.executionKind === "native"
          ? `/api/ai/execute/${encodeURIComponent(workflow.executionId)}/approve`
          : `/api/mcp/orchestrate/${encodeURIComponent(workflow.executionId)}/steps/${encodeURIComponent(
              stepId
            )}/approve`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Unable to approve this workflow step."
        );
      }
      const result = isRecord(payload) ? payload : {};
      const nextResearchSources = Array.isArray(
        result.researchSources ?? result.research_sources,
      )
        ? normalizeResearchSources(result.researchSources ?? result.research_sources)
        : workflow.researchSources;
      const nextResearchClaims = Array.isArray(
        result.researchClaims ?? result.research_claims,
      )
        ? normalizeResearchClaims(result.researchClaims ?? result.research_claims)
        : workflow.researchClaims;
      const nextSteps = Array.isArray(result.steps)
        ? result.steps.flatMap((step, index) => {
            const normalized = normalizeStep(step, index);
            return normalized ? [normalized] : [];
          })
        : workflow.steps;

      setUpdatedWorkflow({
        ...workflow,
        status: inferWorkflowStatus(result),
        steps: nextSteps,
        researchSources: nextResearchSources,
        researchClaims: nextResearchClaims,
        needsApproval: result.needsApproval === true,
        resumeAvailable: result.resumeAvailable === true,
        summary: readString(result.summary, workflow.summary),
      });
      toast.success(
        workflow.executionKind === "native"
          ? "Plan approved and execution resumed."
          : "Step approved and workflow resumed."
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to approve this workflow step.");
    } finally {
      setApprovingStepId(null);
    }
  };

  const cancelExecution = async () => {
    if (workflow.executionKind !== "native") return;
    if (!user) {
      toast.error("Sign in again before cancelling this plan.");
      return;
    }

    setApprovingStepId("__cancel__");
    try {
      const token = await user.getIdToken();
      const response = await fetch(
        `/api/ai/execute/${encodeURIComponent(workflow.executionId)}/cancel`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Unable to cancel this plan."
        );
      }

      const result = isRecord(payload) ? payload : {};
      const nextResearchSources = Array.isArray(
        result.researchSources ?? result.research_sources,
      )
        ? normalizeResearchSources(result.researchSources ?? result.research_sources)
        : workflow.researchSources;
      const nextResearchClaims = Array.isArray(
        result.researchClaims ?? result.research_claims,
      )
        ? normalizeResearchClaims(result.researchClaims ?? result.research_claims)
        : workflow.researchClaims;
      const nextSteps = Array.isArray(result.steps)
        ? result.steps.flatMap((step, index) => {
            const normalized = normalizeStep(step, index);
            return normalized ? [normalized] : [];
          })
        : workflow.steps;
      setUpdatedWorkflow({
        ...workflow,
        status: inferWorkflowStatus(result),
        steps: nextSteps,
        researchSources: nextResearchSources,
        researchClaims: nextResearchClaims,
        needsApproval: false,
        resumeAvailable: false,
        summary: readString(result.summary, "Plan cancelled before execution."),
      });
      toast.success("Plan cancelled before execution.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to cancel this plan.");
    } finally {
      setApprovingStepId(null);
    }
  };

  const resumeExecution = async () => {
    if (workflow.executionKind !== "native") return;
    if (!user) {
      toast.error("Sign in again before recovering this plan.");
      return;
    }

    setApprovingStepId("__resume__");
    try {
      const token = await user.getIdToken();
      const response = await fetch(
        `/api/ai/execute/${encodeURIComponent(workflow.executionId)}/resume`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      const payload: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(payload) && typeof payload.error === "string"
            ? payload.error
            : "Unable to recover this plan.",
        );
      }

      const result = isRecord(payload) ? payload : {};
      const nextResearchSources = Array.isArray(
        result.researchSources ?? result.research_sources,
      )
        ? normalizeResearchSources(result.researchSources ?? result.research_sources)
        : workflow.researchSources;
      const nextResearchClaims = Array.isArray(
        result.researchClaims ?? result.research_claims,
      )
        ? normalizeResearchClaims(result.researchClaims ?? result.research_claims)
        : workflow.researchClaims;
      const nextSteps = Array.isArray(result.steps)
        ? result.steps.flatMap((step, index) => {
            const normalized = normalizeStep(step, index);
            return normalized ? [normalized] : [];
          })
        : workflow.steps;
      const needsApproval = result.needsApproval === true;
      setUpdatedWorkflow({
        ...workflow,
        status: inferWorkflowStatus(result),
        steps: nextSteps,
        researchSources: nextResearchSources,
        researchClaims: nextResearchClaims,
        needsApproval,
        resumeAvailable: result.resumeAvailable === true,
        summary: readString(result.summary, workflow.summary),
      });
      toast.success(
        needsApproval
          ? "Recovery paused for your approval before the uncertain step."
          : "Execution recovered and resumed.",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to recover this plan.");
    } finally {
      setApprovingStepId(null);
    }
  };

  return (
    <WorkflowExecutionMonitor
      executionId={workflow.executionId}
      prompt={workflow.prompt}
      title={workflow.executionKind === "native" ? "Rearvy Execution Plan" : undefined}
      executionKind={workflow.executionKind}
      approvalLabel={workflow.executionKind === "native" ? "Approve plan" : undefined}
      cancelLabel={workflow.executionKind === "native" ? "Cancel plan" : undefined}
      showStepApprovalButtons={workflow.executionKind !== "native"}
      status={workflow.status}
      steps={workflow.steps}
      capabilitiesUsed={workflow.capabilitiesUsed}
      mcpServersUsed={workflow.connectorIdsUsed}
      researchSources={workflow.researchSources}
      researchClaims={workflow.researchClaims}
      needsApproval={workflow.needsApproval}
      resumeAvailable={workflow.resumeAvailable}
      resumeLabel="Resume run"
      summary={workflow.summary}
      assumptions={workflow.assumptions}
      approvingStepId={approvingStepId}
      onApproveStep={approveStep}
      onResume={workflow.executionKind === "native" ? resumeExecution : undefined}
      onCancel={workflow.executionKind === "native" ? cancelExecution : undefined}
    />
  );
}
