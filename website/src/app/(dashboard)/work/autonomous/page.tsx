import { Suspense } from "react";

import { SlaveWorkspace } from "@/components/work/slaves/slave-workspace";
import { COWORKER_LABEL } from "@/lib/work/coworkers/coworker-labels";

export const metadata = {
  title: COWORKER_LABEL.plural,
};

export default function AutonomousWorkPage() {
  // useSearchParams needs a boundary so the rest of the page can prerender.
  return (
    <Suspense fallback={null}>
      <SlaveWorkspace />
    </Suspense>
  );
}
