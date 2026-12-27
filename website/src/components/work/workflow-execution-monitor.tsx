"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CheckCircle2,
  Clock,
  AlertTriangle,
  Download,
  Loader2,
  Play,
  RotateCw,
  Server,
  Layers,
  ChevronRight,
  ExternalLink,
  ShieldCheck,
  X,
} from "lucide-react";
import { buildWorkflowReport } from "@/lib/ai/execution/workflow-report";

export type WorkflowStep = {
  id: string;
  name: string;
  capability: string;
  connector_name?: string;
  operation_name?: string;
  mcp_server_name?: string;
  status:
    | "pending"
    | "running"
    | "succeeded"
    | "failed"
    | "skipped"
    | "blocked"
    | "awaiting_approval"
    | "awaiting_connection"
    | "awaiting_input";
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: string;
};

export type WorkflowResearchSource = {
  id: string;
  title: string;
  url: string;
  source?: string;
  snippet?: string;
  contentExcerpt?: string;
  query?: string;
  kind?: "search_result" | "page";
  rank?: number | null;
  observedAt?: string;
  fetchedAt?: string;
  fetchMethod?: string;
};

export type WorkflowResearchClaim = {
  id: string;
  claim: string;
  sourceIds: string[];
  support: "supported" | "conflicting" | "insufficient";
};

export type WorkflowExecutionMonitorProps = {
  executionId: string;
  prompt: string;
  status:
    | "planning"
    | "executing"
    | "waiting"
    | "completed"
    | "partially_completed"
    | "failed"
    | "retrying"
    | "canceled";
  steps: WorkflowStep[];
  capabilitiesUsed: string[];
  mcpServersUsed: string[];
  researchSources?: WorkflowResearchSource[];
  researchClaims?: WorkflowResearchClaim[];
  needsApproval: boolean;
  summary?: string;
  assumptions?: string[];
  title?: string;
  executionKind?: "connector" | "native";
  approvalLabel?: string;
  cancelLabel?: string;
  resumeLabel?: string;
  showStepApprovalButtons?: boolean;
  approvingStepId?: string | null;
  onApproveStep?: (stepId: string) => void | Promise<void>;
  resumeAvailable?: boolean;
  onResume?: () => void | Promise<void>;
  onCancel?: () => void | Promise<void>;
};

export function WorkflowExecutionMonitor({
  executionId,
  prompt,
  status,
  steps,
  capabilitiesUsed,
  researchSources = [],
  researchClaims = [],
  needsApproval,
  summary,
  assumptions = [],
  title = "Connected App Workflow",
  executionKind = "connector",
  approvalLabel = "Approve",
  cancelLabel = "Cancel",
  resumeLabel = "Resume",
  showStepApprovalButtons = true,
  approvingStepId = null,
  onApproveStep,
  resumeAvailable = false,
  onResume,
  onCancel,
}: WorkflowExecutionMonitorProps) {
  const [selectedStep, setSelectedStep] = useState<WorkflowStep | null>(null);

  const downloadResearchReport = () => {
    const report = buildWorkflowReport({
      executionId,
      executionKind,
      prompt,
      status,
      summary,
      assumptions,
      capabilitiesUsed,
      researchClaims,
      steps: steps.map((step) => ({
        id: step.id,
        name: step.name,
        status: step.status,
        capability: step.capability,
        connectorName: step.connector_name,
        operationName: step.operation_name,
        error: step.error,
      })),
      researchSources,
    });
    const fileStem =
      prompt
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "research";
    const blob = new Blob([report], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `rearvy-${fileStem}-report.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const getStatusBadge = (st: string) => {
    switch (st) {
      case "completed":
      case "succeeded":
        return (
          <Badge className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/20 border-emerald-500/30">
            <CheckCircle2 className="mr-1 h-3 w-3" /> Completed
          </Badge>
        );
      case "executing":
      case "running":
        return (
          <Badge className="bg-sky-500/10 text-sky-600 dark:text-sky-400 hover:bg-sky-500/20 border-sky-500/30 animate-pulse">
            <Loader2 className="mr-1 h-3 w-3 animate-spin" /> Executing
          </Badge>
        );
      case "waiting":
      case "awaiting_approval":
        return (
          <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 border-amber-500/30">
            <ShieldCheck className="mr-1 h-3 w-3" /> Awaiting Approval
          </Badge>
        );
      case "awaiting_connection":
        return (
          <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 border-amber-500/30">
            <Server className="mr-1 h-3 w-3" /> Connection Needed
          </Badge>
        );
      case "awaiting_input":
        return (
          <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 border-amber-500/30">
            <Clock className="mr-1 h-3 w-3" /> Input Needed
          </Badge>
        );
      case "partially_completed":
        return (
          <Badge className="bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-500/20 border-amber-500/30">
            <AlertTriangle className="mr-1 h-3 w-3" /> Partially Completed
          </Badge>
        );
      case "failed":
      case "blocked":
        return (
          <Badge className="bg-rose-500/10 text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 border-rose-500/30">
            <AlertTriangle className="mr-1 h-3 w-3" /> Failed
          </Badge>
        );
      case "canceled":
        return (
          <Badge variant="outline" className="text-muted-foreground">
            <X className="mr-1 h-3 w-3" /> Canceled
          </Badge>
        );
      default:
        return (
          <Badge variant="outline" className="text-muted-foreground">
            <Clock className="mr-1 h-3 w-3" /> Pending
          </Badge>
        );
    }
  };

  return (
    <Card className="overflow-hidden border-indigo-500/20 shadow-md">
      <CardHeader className="bg-muted/40 p-4 pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="h-5 w-5 text-indigo-500" />
            <CardTitle className="text-base font-semibold">{title}</CardTitle>
          </div>
          {getStatusBadge(status)}
        </div>
        <p className="mt-1 text-xs text-muted-foreground line-clamp-1">Prompt: &quot;{prompt}&quot;</p>
        {summary ? <p className="mt-1 text-xs text-muted-foreground">{summary}</p> : null}
        {needsApproval && !showStepApprovalButtons && onApproveStep ? (
          <div className="mt-3 flex justify-end gap-2">
            {onCancel ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-8 text-xs"
                disabled={approvingStepId !== null}
                onClick={() => onCancel()}
              >
                <X className="mr-1 h-3 w-3" />
                {cancelLabel}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
              disabled={approvingStepId !== null}
              onClick={() => onApproveStep(steps[0]?.id ?? "")}
            >
              {approvingStepId !== null ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <Play className="mr-1 h-3 w-3" />
              )}
              {approvalLabel}
            </Button>
          </div>
        ) : null}
        {resumeAvailable && onResume ? (
          <div className="mt-3 flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              className="h-8 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
              disabled={approvingStepId !== null}
              onClick={() => onResume()}
            >
              {approvingStepId !== null ? (
                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
              ) : (
                <RotateCw className="mr-1 h-3 w-3" />
              )}
              {resumeLabel}
            </Button>
          </div>
        ) : null}
      </CardHeader>

      <CardContent className="p-4 space-y-4">
        {/* Capability Tags */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="text-muted-foreground font-medium mr-1">Capabilities:</span>
          {capabilitiesUsed.map((cap) => (
            <Badge key={cap} variant="secondary" className="text-[10px] font-normal py-0 px-2">
              {cap}
            </Badge>
          ))}
        </div>

        {researchSources.length > 0 || researchClaims.length > 0 ? (
          <div className="rounded-[8px] border border-border/60 bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <p className="text-xs font-medium text-foreground">Sources</p>
                <Badge variant="secondary" className="text-[10px] font-normal py-0 px-2">
                  {researchSources.length}
                </Badge>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[10px]"
                onClick={downloadResearchReport}
              >
                <Download className="mr-1 h-3 w-3" />
                Download report
              </Button>
            </div>
            {researchClaims.length > 0 ? (
              <div className="mt-3 space-y-2 border-t border-border/50 pt-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-foreground">Evidence-linked findings</p>
                  <Badge variant="secondary" className="text-[10px] font-normal py-0 px-2">
                    {researchClaims.length}
                  </Badge>
                </div>
                <div className="space-y-2">
                  {researchClaims.map((claim) => {
                    const evidence = claim.sourceIds
                      .map((sourceId) => researchSources.find((source) => source.id === sourceId))
                      .filter((source): source is WorkflowResearchSource => Boolean(source));
                    const supportLabel =
                      claim.support === "supported"
                        ? "Supported"
                        : claim.support === "conflicting"
                          ? "Conflicting"
                          : "Needs support";
                    return (
                      <div key={claim.id} className="rounded-md border border-border/50 bg-background/60 px-2.5 py-2">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs leading-5 text-foreground">{claim.claim}</p>
                          <Badge
                            variant="outline"
                            className={`shrink-0 text-[10px] font-normal ${
                              claim.support === "supported"
                                ? "border-emerald-500/30 text-emerald-600 dark:text-emerald-400"
                                : claim.support === "conflicting"
                                  ? "border-amber-500/30 text-amber-600 dark:text-amber-400"
                                  : "border-rose-500/30 text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {supportLabel}
                          </Badge>
                        </div>
                        {evidence.length > 0 ? (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {evidence.map((source) => (
                              <a
                                key={`${claim.id}:${source.id}`}
                                href={source.url}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex max-w-full items-center gap-1 rounded border border-border/60 px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-muted/40 hover:text-foreground"
                              >
                                <span className="max-w-[220px] truncate">{source.title}</span>
                                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              </a>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-1 text-[10px] text-muted-foreground">
                            No matching source record was retained for this finding.
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <div className="mt-2 space-y-1.5">
              {researchSources.map((source) => (
                <a
                  key={source.id}
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="group/source flex items-start justify-between gap-2 rounded-md border border-border/50 bg-background/60 px-2.5 py-2 transition-colors hover:bg-muted/40"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {source.title}
                    </span>
                    <span className="block truncate text-[10px] text-muted-foreground">
                      {source.source || source.url}
                    </span>
                    {source.snippet || source.contentExcerpt ? (
                      <span className="mt-0.5 block line-clamp-2 text-[10px] text-muted-foreground">
                        {source.snippet || source.contentExcerpt}
                      </span>
                    ) : null}
                  </span>
                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground transition-colors group-hover/source:text-foreground" />
                </a>
              ))}
            </div>
          </div>
        ) : null}

        {assumptions.length > 0 ? (
          <div className="rounded-[8px] border border-border/60 bg-muted/20 p-3 text-xs">
            <p className="font-medium text-foreground">Plan assumptions</p>
            <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
              {assumptions.map((assumption) => (
                <li key={assumption}>{assumption}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* Workflow Steps DAG Timeline */}
        <div className="space-y-2">
          {steps.map((step, idx) => (
            <div
              key={step.id}
              onClick={() => setSelectedStep(step)}
              className={`group flex items-center justify-between p-3 rounded-lg border text-sm cursor-pointer transition-colors ${
                selectedStep?.id === step.id
                  ? "border-indigo-500 bg-indigo-50/50 dark:bg-indigo-950/30"
                  : "border-border/60 hover:bg-muted/30"
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                  {idx + 1}
                </div>
                <div className="min-w-0">
                  <div className="font-medium truncate">{step.name}</div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex items-center gap-1">
                      <Server className="h-3 w-3 text-indigo-400" />
                      {step.connector_name || step.mcp_server_name || "Connection needed"}
                    </span>
                    <span>•</span>
                    <span className="capitalize">
                      {step.operation_name || step.capability.replaceAll("_", " ")}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {showStepApprovalButtons && step.status === "awaiting_approval" && onApproveStep ? (
                  <Button
                    size="sm"
                    className="h-7 text-xs bg-indigo-600 hover:bg-indigo-700 text-white"
                    disabled={approvingStepId === step.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      onApproveStep(step.id);
                    }}
                  >
                    {approvingStepId === step.id ? (
                      <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                    ) : (
                      <Play className="mr-1 h-3 w-3" />
                    )}
                    {approvalLabel}
                  </Button>
                ) : null}
                {getStatusBadge(step.status)}
                <ChevronRight className="h-4 w-4 text-muted-foreground opacity-50 group-hover:opacity-100" />
              </div>
            </div>
          ))}
        </div>

        {/* Selected Step Inspector Drawer */}
        {selectedStep ? (
          <div className="rounded-lg border bg-muted/20 p-3 text-xs space-y-2">
            <div className="flex items-center justify-between font-semibold">
              <span>Step Inspection: {selectedStep.name}</span>
              <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[10px]" onClick={() => setSelectedStep(null)}>
                Close
              </Button>
            </div>
            {selectedStep.error ? (
              <div className="text-rose-600 dark:text-rose-400 font-medium">
                Error: {selectedStep.error}
              </div>
            ) : null}
            {selectedStep.output ? (
              <pre className="p-2 rounded bg-muted/60 max-h-32 overflow-auto font-mono text-[11px]">
                {JSON.stringify(selectedStep.output, null, 2)}
              </pre>
            ) : (
              <p className="text-muted-foreground italic">No output artifacts generated yet.</p>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
