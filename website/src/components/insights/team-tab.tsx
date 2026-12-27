"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import { Card } from "@/components/ui/card";
import { summarizeTeam, type TeamAssistant, type TeamMember, type TeamOverview, type TeamTask } from "@/lib/insights/team-overview";
import { insightsFetch } from "./insights-api";

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <Card className="gap-1 border-border/50 p-4 shadow-sm">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tracking-tight">{value}</p>
    </Card>
  );
}

/** Owner only: what each person's assistant did in the last 30 days. */
export function TeamTab() {
  const [team, setTeam] = useState<TeamOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      insightsFetch<{ members: TeamMember[] }>("/api/business-accounts/team"),
      insightsFetch<{ items: TeamAssistant[] }>("/api/business-accounts/assistants"),
      insightsFetch<{ tasks: TeamTask[] }>("/api/business-accounts/work/tasks"),
    ])
      .then(([members, assistants, tasks]) => setTeam(summarizeTeam({ members: members.members, assistants: assistants.items, tasks: tasks.tasks })))
      .catch((loadError) => setError(loadError instanceof Error ? loadError.message : "Could not load your team."));
  }, []);

  if (error) return <p role="alert" className="text-sm text-destructive">{error}</p>;
  if (!team) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your team…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="People" value={team.totals.people} />
        <Stat label="Assistants" value={team.totals.assistants} />
        <Stat label={`Tasks, last ${team.windowDays} days`} value={team.totals.tasks} />
        <Stat label="Waiting on a decision" value={team.totals.waiting} />
      </div>

      {team.totals.waitingOverADay > 0 ? (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-sm">
          {team.totals.waitingOverADay} {team.totals.waitingOverADay === 1 ? "item has" : "items have"} been waiting for a decision for over a day.
        </p>
      ) : null}
      {team.quiet.length > 0 ? (
        <p className="text-sm text-muted-foreground">No assistant activity in the last two weeks: {team.quiet.join(", ")}.</p>
      ) : null}

      <Card className="gap-0 overflow-hidden border-border/50 p-0 shadow-sm">
        <ul className="divide-y divide-border/60">
          {team.members.map((person) => (
            <li key={person.memberId} className="grid gap-2 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-center">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">
                  {person.name}
                  {person.role === "owner" ? <span className="font-normal text-muted-foreground"> · owner</span> : null}
                  {!person.active ? <span className="font-normal text-muted-foreground"> · disabled</span> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {person.assistantName ? `Assistant ${person.assistantName}` : "No named assistant yet"}
                  {person.assistantJob ? ` · ${person.assistantJob}` : ""}
                  {` · ${person.playbooks} learned ${person.playbooks === 1 ? "routine" : "routines"}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground sm:justify-end">
                <span><span className="font-medium text-foreground">{person.tasks}</span> tasks</span>
                <span><span className="font-medium text-foreground">{person.done}</span> done</span>
                <span><span className="font-medium text-foreground">{person.waiting}</span> waiting</span>
                {person.rejected > 0 ? <span><span className="font-medium text-foreground">{person.rejected}</span> rejected</span> : null}
                {person.approvalRate !== null ? <span><span className="font-medium text-foreground">{person.approvalRate}%</span> approved</span> : null}
                {person.selfStarted > 0 ? <span><span className="font-medium text-foreground">{person.selfStarted}</span> started by assistant</span> : null}
                {person.lastActiveAt ? <span>Last active {new Date(person.lastActiveAt).toLocaleDateString()}</span> : null}
              </div>
            </li>
          ))}
        </ul>
      </Card>

      <p className="text-xs text-muted-foreground">
        This shows work done through assistants (calls, texts, notes and prepared documents) and what people decided about it. It does not measure
        the person: judgment, relationships and work outside Rearvy are not visible here.
      </p>
    </div>
  );
}
