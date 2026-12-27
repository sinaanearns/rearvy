"use client";

import Link from "next/link";
import { FolderOpen } from "lucide-react";
import { useCallback, useState } from "react";

import type { ConnectedWorkspaceApp } from "@/lib/workspace/connected-apps";
import { WorkspaceAppsPanel } from "@/components/workspace/workspace-apps-panel";
import { WorkspaceRunPanel } from "@/components/workspace/workspace-run-panel";

function WorkspacePageContent() {
  const [prompt, setPrompt] = useState("");

  const addAppToPrompt = useCallback((app: ConnectedWorkspaceApp) => {
    setPrompt((current) => {
      const instruction = "Use " + app.name + " for this work.";
      return current.trim()
        ? current.trimEnd() + "\n\n" + instruction
        : instruction + " ";
    });
  }, []);

  return (
    <div className="flex min-h-full flex-col gap-4">
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(18rem,0.8fr)]">
        <div className="min-w-0 space-y-4">
          <WorkspaceRunPanel prompt={prompt} onPromptChange={setPrompt} />
        </div>

        <div className="min-w-0">
          <WorkspaceAppsPanel onSelectApp={addAppToPrompt} />
        </div>
      </div>

      <section className="rounded-2xl border border-dashed border-border/70 bg-background/20 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <FolderOpen className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <p className="text-sm font-medium">One workspace for every outcome</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              Connect more services in Integrations when a run needs additional business context or execution access.
            </p>
            <Link
              href="/settings?tab=accounts"
              className="mt-2 inline-flex text-xs font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Manage integrations
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}

export default function WorkspacePage() {
  return <WorkspacePageContent />;
}
