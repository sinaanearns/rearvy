import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { GlobeOrb } from "@/app/dictation-overlay/notch/globe-orb";

export const workflowCardClass = "rounded-[16px] border border-white/10 bg-white/[0.04] p-4";

/** Shared presentation for illustrated workflows; no live actions are performed. */
export function WorkflowExample({ title, children }: { title: string; children: ReactNode }) {
  return <div className="absolute inset-x-[7%] top-0 bottom-4 flex flex-col overflow-hidden rounded-b-[26px] border-x border-b border-white/10 bg-[#050608] text-white shadow-xl">
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-4"><GlobeOrb size={22} /><span className="min-w-0 flex-1 text-[13px] font-medium">{title}</span><span className="text-[9px] text-white/40">Example workflow</span></div>
    <div className="min-h-0 space-y-4 p-4 text-[12px] leading-6 sm:p-5">{children}</div>
  </div>;
}

export function WorkflowStatus({ children }: { children: ReactNode }) {
  return <p className="flex items-start gap-2 text-[11px] text-white/60"><Check className="mt-1 h-3.5 w-3.5 shrink-0 text-[#7de7c7]" />{children}</p>;
}
