"use client";

import {
  AlertTriangle,
  Check,
  CircleDollarSign,
  ExternalLink,
  ShieldCheck,
  Timer,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { WorkActionRequest, WorkMission } from "@/lib/firebase/schema";

type MissionActionApprovalQueueProps = {
  actionRequests: WorkActionRequest[];
  missions: WorkMission[];
  busyMissionId: string | null;
  onReview: (
    request: WorkActionRequest,
    action: "approve" | "reject"
  ) => Promise<void>;
};

const SENSITIVE_INPUT_KEY =
  /(?:password|passwd|secret|token|cookie|authorization|api[_-]?key|private[_-]?key|credential)/i;

function sanitizeActionValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") return value.trim().slice(0, 1_000);
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitizeActionValue(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(
      value as Record<string, unknown>
    ).slice(0, 50)) {
      result[key] = SENSITIVE_INPUT_KEY.test(key)
        ? "[redacted]"
        : sanitizeActionValue(entry, depth + 1);
    }
    return result;
  }
  return String(value).slice(0, 500);
}

function formatArguments(request: WorkActionRequest) {
  const argumentsValue = request.action_payload.arguments ?? request.action_payload;
  try {
    const serialized = JSON.stringify(sanitizeActionValue(argumentsValue), null, 2);
    return serialized.length > 2_000
      ? `${serialized.slice(0, 2_000)}\n…`
      : serialized;
  } catch {
    return "[Action inputs could not be rendered safely]";
  }
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

function formatExpiry(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Invalid expiry";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function actionLabel(request: WorkActionRequest) {
  if (request.tool_name) return `Rearvy tool · ${request.tool_name}`;
  if (request.mcp_server_id && request.operation_name) {
    return `Connected tool · ${request.mcp_server_id}/${request.operation_name}`;
  }
  return `Capability · ${request.capability_id}`;
}

function missionLabel(request: WorkActionRequest, missions: WorkMission[]) {
  return (
    missions.find((mission) => mission.id === request.mission_id)?.title ??
    "Autonomous mission"
  );
}

export function MissionActionApprovalQueue({
  actionRequests,
  missions,
  busyMissionId,
  onReview,
}: MissionActionApprovalQueueProps) {
  const pendingRequests = actionRequests.filter(
    (request) => request.status === "pending"
  );
  if (pendingRequests.length === 0) return null;

  return (
    <section className="space-y-3" aria-labelledby="mission-action-approvals-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="mission-action-approvals-heading" className="text-base font-semibold">
            Action approvals
          </h2>
          <p className="text-xs text-muted-foreground">
            Review the exact external action before Rearvy performs it.
          </p>
        </div>
        <Badge variant="outline">
          {pendingRequests.length} pending
        </Badge>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {pendingRequests.map((request) => {
          const busy = busyMissionId === request.mission_id;
          return (
            <Card
              key={request.id}
              className="rounded-[8px] border-border/80 shadow-sm"
            >
              <CardHeader className="gap-3 pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <CardTitle className="text-base">
                      {missionLabel(request, missions)}
                    </CardTitle>
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {actionLabel(request)}
                    </p>
                  </div>
                  <Badge variant="secondary">{request.risk} action</Badge>
                </div>
                <div className="flex items-start gap-2 rounded-[8px] border border-border/70 bg-muted/20 p-3">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                    aria-hidden
                  />
                  <p className="text-xs leading-5 text-muted-foreground">
                    {request.reason ||
                      "This action needs your approval under the mission policy."}
                  </p>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <dl className="grid gap-3 text-xs sm:grid-cols-2">
                  <div className="flex items-start gap-2">
                    <ExternalLink
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <dt className="font-medium text-foreground">Destination</dt>
                      <dd className="mt-0.5 break-all text-muted-foreground">
                        {request.destination ?? "No external destination supplied"}
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2">
                    <CircleDollarSign
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <div>
                      <dt className="font-medium text-foreground">Cost boundary</dt>
                      <dd className="mt-0.5 text-muted-foreground">
                        {formatCurrency(request.model_cost_cents)} AI · {formatCurrency(request.external_spend_cents)} external
                      </dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-2 sm:col-span-2">
                    <Timer
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <div>
                      <dt className="font-medium text-foreground">Approval expires</dt>
                      <dd className="mt-0.5 text-muted-foreground">
                        {formatExpiry(request.expires_at)}
                      </dd>
                    </div>
                  </div>
                </dl>

                <div className="rounded-[8px] border border-border/70 bg-muted/20 p-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden
                    />
                    <p className="text-xs font-medium">Reviewed inputs</p>
                  </div>
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-muted-foreground">
                    {formatArguments(request)}
                  </pre>
                  <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                    Sensitive credential fields are redacted. Approval is bound to
                    this exact action and expires automatically.
                  </p>
                </div>

                <div className="flex flex-wrap justify-end gap-2 border-t border-border/70 pt-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void onReview(request, "reject")}
                  >
                    <X className="h-4 w-4" aria-hidden />
                    Reject
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => void onReview(request, "approve")}
                  >
                    <Check className="h-4 w-4" aria-hidden />
                    Approve action
                  </Button>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}
