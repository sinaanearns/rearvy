import { ArrowUp, Check, ChevronDown, Monitor, MousePointer2, Plus, Puzzle } from "lucide-react";

import { AnimatedPreview } from "./animated-preview";

function MiniWindowChrome({ title }: { title?: string }) {
  return (
    <div className="flex items-center gap-1.5 px-3.5 pt-3">
      <span className="h-2 w-2 rounded-full bg-white/25" />
      <span className="h-2 w-2 rounded-full bg-white/25" />
      <span className="h-2 w-2 rounded-full bg-white/25" />
      {title ? <span className="ml-2 truncate text-[10px] text-white/45">{title}</span> : null}
    </div>
  );
}

const miniWindowClass =
  "absolute inset-x-[10%] bottom-[-6%] top-[14%] overflow-hidden rounded-[14px] border border-white/[0.12] bg-[#141418]/95 shadow-[0_24px_60px_rgba(12,10,48,0.45)]";

export function MiniDesktopWindow() {
  return (
    <AnimatedPreview name="cloud computer" className="desktop-demo absolute inset-x-[6%] top-[11%] bottom-[-6%] overflow-hidden rounded-[1.2em] border border-white/15 bg-[#141418]/95 text-white shadow-[0_24px_60px_rgba(12,10,48,0.45)]">
      <div className="flex items-center gap-[0.38em] border-b border-white/10 px-[1em] py-[0.85em]">
        {[1, 2, 3].map(dot => <span key={dot} className="size-[0.5em] rounded-full bg-white/25" />)}
        <span className="ml-[0.6em] font-semibold">Rearvy Chat</span>
        <Monitor size="1.2em" className="ml-auto text-white/70" />
      </div>
      <div className="absolute left-[0.9em] top-[4.6em] w-[35%]">
        <div className="rounded-[1em] rounded-br-[0.25em] bg-white/10 p-[0.8em]">Check last week’s revenue.</div>
        <div className="mt-[1.5em] flex items-center gap-[0.45em] font-semibold">
          <span className="size-[1.2em] rounded-full bg-gradient-to-br from-cyan-100 via-indigo-400 to-blue-800 shadow-[0_0_12px_#6478ff88]" />
          Rearvy
        </div>
        <div className="desktop-progress absolute mt-[0.6em] text-white/70">Checking sales…</div>
        <div className="desktop-result mt-[0.6em]">
          <strong className="text-[1.55em] tracking-tight">$4,120</strong>
          <p className="mt-[0.25em] text-emerald-300">Up 12% from the week before.</p>
        </div>
      </div>
      <div className="desktop-panel absolute right-[2.6%] top-[4em] w-[57%] overflow-hidden rounded-[0.9em] border border-white/15 bg-[#22232a]">
        <div className="flex items-center gap-[0.45em] px-[0.75em] py-[0.65em] font-medium">
          <Monitor size="1.15em" />Cloud computer
          <span className="ml-auto size-[0.55em] rounded-full bg-emerald-300" />
        </div>
        <div className="relative bg-gradient-to-br from-sky-200 via-indigo-400 to-violet-800 px-[0.85em] py-[1.3em]">
          <div className="overflow-hidden rounded-[0.6em] bg-white text-[#151527] shadow-lg">
            <div className="flex items-center gap-[0.35em] bg-[#e9ebf4] px-[0.8em] py-[0.6em]">
              {["#fa827a", "#f5be48", "#5ccc8a"].map(color => <span key={color} style={{ background: color }} className="size-[0.42em] rounded-full" />)}
              <span className="ml-[0.3em] text-[0.8em]">Sales dashboard</span>
            </div>
            <div className="p-[0.85em]">
              <div className="desktop-filter inline-flex items-center gap-[0.4em] rounded-[0.45em] bg-indigo-50 px-[0.6em] py-[0.35em] font-medium">
                Last week <ChevronDown size="1em" />
              </div>
              <div className="desktop-total mt-[0.35em] flex items-center justify-between font-semibold">
                <span className="text-[1.35em]">$4,120</span><span className="text-emerald-700">+12%</span>
              </div>
              <div className="mt-[0.5em] flex h-[4.6em] items-end justify-between gap-[0.35em] border-b border-indigo-100">
                {[37, 58, 45, 67, 88, 71, 100].map(height => (
                  <span key={height} style={{ height: height + "%" }} className="desktop-bar flex-1 rounded-t-[0.23em] bg-gradient-to-t from-indigo-600 to-indigo-400" />
                ))}
              </div>
            </div>
          </div>
          <MousePointer2 className="desktop-pointer absolute left-[48%] top-[35%] fill-black text-white drop-shadow" size="1.55em" />
        </div>
      </div>
      <div className="absolute bottom-[12%] left-[3%] flex w-[80%] items-center gap-[0.65em] rounded-full border border-white/10 bg-white/5 p-[0.48em] pl-[0.9em] text-white/60">
        <Plus size="1.1em" />Ask Rearvy anything
        <span className="ml-auto grid size-[1.8em] place-items-center rounded-full bg-white text-black"><ArrowUp size="1.1em" /></span>
      </div>
    </AnimatedPreview>
  );
}

export function MiniBrowserWindow({ host }: { host: string }) {
  return (
    <div className={miniWindowClass}>
      <div className="flex items-center gap-2 pr-3.5">
        <MiniWindowChrome />
        <span className="mt-3 min-w-0 flex-1 truncate rounded-full bg-white/[0.07] px-3 py-1 text-center text-[10px] text-white/55">
          {host}/chat
        </span>
      </div>
      <div className="px-3.5 pt-5">
        <p className="ml-auto w-fit rounded-[10px] bg-white/[0.1] px-2.5 py-1.5 text-[11px] text-white/85">
          Summarize yesterday&apos;s orders
        </p>
        <p className="mt-3 text-[11px] leading-[1.6] text-white/80">
          38 orders and $4,120 in revenue. Two refunds need your review before end of day.
        </p>
        <div className="mt-2.5 flex gap-1.5">
          {["Shopify", "Stripe"].map((source) => (
            <span key={source} className="rounded-full border border-white/12 px-2 py-0.5 text-[9.5px] text-white/60">
              {source}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MiniBrowserRelayWindow() {
  return (
    <AnimatedPreview name="Browser Relay" className="relay-demo absolute inset-x-[6%] bottom-[-6%] top-[11%] overflow-hidden rounded-[1.2em] border border-white/15 bg-[#141418]/95 text-white shadow-[0_24px_60px_rgba(12,10,48,0.45)]">
      <div className="flex items-center gap-[0.4em] border-b border-white/10 p-[0.9em]">
        {[1, 2, 3].map(dot => <span key={dot} className="size-[0.5em] rounded-full bg-white/25" />)}
        <span className="mx-[0.45em] flex-1 rounded-full bg-white/[0.07] py-[0.4em] text-center text-[0.9em] text-white/75">
          store.example.com/orders
        </span>
        <span className="flex items-center gap-[0.4em] rounded-full border border-emerald-400/30 bg-emerald-400/10 px-[0.7em] py-[0.35em] text-[0.9em] text-emerald-200">
          <Puzzle size="1.05em" /> Paired
        </span>
      </div>
      <div className="relative mx-[1.25em] mt-[1.25em]">
        <div className="flex items-center justify-between">
          <span className="text-[1.4em] font-semibold">Orders</span>
          <span className="flex items-center gap-[0.35em] text-white/65"><Check size="1em" /> Signed in</span>
        </div>
        <div className="relative my-[0.8em] flex w-fit rounded-[0.65em] bg-white/5 p-[0.25em] text-center">
          <span className="relay-selection absolute inset-y-[0.25em] left-[0.25em] w-[9em] rounded-[0.5em] bg-indigo-500/40" />
          <span className="relative w-[9em] py-[0.45em]">All orders</span>
          <span className="relative w-[9em] py-[0.45em]">Unfulfilled</span>
        </div>
        <div className="relative overflow-hidden rounded-[0.75em] border border-white/10 bg-white/[0.035]">
          {[["#1048", "Express"], ["#1047", "Standard"], ["#1046", "Standard"], ["#1045", "Express"]].map(([id, shipping], index) => (
            <div key={id} className="relay-order grid h-[3em] grid-cols-[1fr_1.25fr_1fr] items-center border-b border-white/10 px-[1em] last:border-0">
              <span className="font-medium">{id}</span>
              <span className="text-white/65">{shipping}</span>
              {index === 1 ? (
                <span className="flex items-center justify-end gap-[0.35em] text-emerald-300"><Check size="1em" />Shipped</span>
              ) : (
                <span className="flex items-center justify-end gap-[0.35em] text-amber-200"><span className="size-[0.45em] rounded-full bg-current" />Pending</span>
              )}
            </div>
          ))}
          <div className="relay-scan absolute inset-x-0 top-0 h-[3em] border-b border-cyan-200/75 bg-gradient-to-t from-cyan-300/20 to-transparent" />
        </div>
        <MousePointer2 className="relay-cursor absolute left-[14em] top-[4.7em] fill-white text-black drop-shadow" size="1.65em" />
        <div className="relay-summary absolute inset-x-0 top-[16.6em] flex items-center gap-[0.85em] rounded-[0.85em] border border-indigo-300/25 bg-indigo-400/10 p-[0.85em]">
          <span className="grid size-[2.4em] place-items-center rounded-full bg-indigo-400/20 text-indigo-200"><Puzzle size="1.2em" /></span>
          <div>
            <p className="text-[0.9em] text-indigo-200">Rearvy Browser Relay</p>
            <p className="font-medium">14 unfulfilled orders ready for review</p>
          </div>
        </div>
      </div>
    </AnimatedPreview>
  );
}

export function MiniTerminalWindow({ command }: { command: string }) {
  return (
    <div className={`${miniWindowClass} font-mono`}>
      <MiniWindowChrome title="Windows PowerShell" />
      <div className="space-y-1 px-3.5 pt-4 text-[10.5px] leading-[1.55]">
        <p className="break-all text-white/85">
          <span className="text-[#7de7c7]">PS C:\Users\you&gt;</span> {command}
        </p>
        <p className="text-white/55">Downloading Rearvy Desktop installer...</p>
        <p className="text-white/55">Starting Rearvy Setup...</p>
        <p className="text-white/85">
          <span className="text-[#7de7c7]">PS C:\Users\you&gt;</span>
          <span className="rearvy-sky-caret" />
        </p>
      </div>
    </div>
  );
}
