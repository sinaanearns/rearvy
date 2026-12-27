"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import {
  GlimsEmbeddedWorkspace,
  normalizeGlimsTab,
} from "@/components/apps/glims-embedded-workspace";
import { Button } from "@/components/ui/button";

function GlimsWorkspacePageContent() {
  const searchParams = useSearchParams();
  const initialTab = normalizeGlimsTab(searchParams.get("tab"));

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" asChild>
          <Link href="/apps">
            <ArrowLeft className="h-4 w-4" />
            Back to Apps
          </Link>
        </Button>
        <p className="hidden text-xs text-muted-foreground sm:block">
          Share any reel inside Glims with Rearvy to continue working on it in Rearvy Chat.
        </p>
      </div>

      <GlimsEmbeddedWorkspace
        initialTab={initialTab}
        frameClassName="h-[calc(100dvh-11.5rem)] min-h-[540px]"
      />
    </div>
  );
}

export default function GlimsAppWorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-64 items-center justify-center rounded-2xl border border-border/70 bg-card/30 text-sm text-muted-foreground">
          Loading Glims…
        </div>
      }
    >
      <GlimsWorkspacePageContent />
    </Suspense>
  );
}
