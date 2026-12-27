import { Suspense } from "react";

import { AppsCatalogPage } from "@/components/apps/apps-catalog-page";

function AppsLoading() {
  return (
    <div className="flex min-h-48 items-center justify-center rounded-2xl border border-border/70 bg-card/30 text-sm text-muted-foreground">
      Loading Apps…
    </div>
  );
}

export default function AppsPage() {
  return (
    <Suspense fallback={<AppsLoading />}>
      <AppsCatalogPage />
    </Suspense>
  );
}
