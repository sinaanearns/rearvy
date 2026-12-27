import { ArrowUp, Check, ChevronDown, Mic, Plus, Puzzle } from "lucide-react";

/** Static previews of the installation surfaces; feature workflows share the looping example player. */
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
    <div className={miniWindowClass}>
      <MiniWindowChrome />
      <div className="flex flex-col items-center pt-[13%]">
        <p className="text-[15px] font-semibold text-white">Let&apos;s get to work</p>
        <p className="mt-0.5 flex items-center gap-1 text-[12px] text-white/55">
          Store operations
          <ChevronDown className="h-3 w-3" />
        </p>
      </div>
      <div className="absolute inset-x-3.5 bottom-[16%] rounded-[12px] border border-white/10 bg-white/[0.045] p-2.5">
        <p className="truncate text-[11px] text-white/70">Prep Monday&apos;s revenue review</p>
        <div className="mt-3 flex items-center justify-between text-white/55">
          <Plus className="h-3.5 w-3.5" />
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#0b0b0f]">
            <ArrowUp className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
    </div>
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

export function MiniAndroidPhone() {
  return (
    <div className="absolute inset-x-[20%] bottom-[-8%] top-[10%] overflow-hidden rounded-t-[20px] border border-white/[0.14] bg-[#141418]/95 shadow-[0_24px_60px_rgba(12,10,48,0.45)] sm:inset-x-[23%]">
      <div className="flex justify-center pt-2.5">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-black/65 px-2.5 py-1 text-[9.5px] font-medium text-white/90">
          <span className="h-1.5 w-1.5 rounded-full bg-[#6ee7b7]" />
          Maria · 2 live
        </div>
      </div>
      <div className="space-y-2 px-3 pt-3">
        <div className="rounded-[10px] border border-white/10 bg-white/[0.055] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-medium text-white/90">Approve supplier quote</span>
            <span className="rounded-full bg-white/[0.1] px-1.5 py-0.5 text-[8.5px] text-white/70">Island</span>
          </div>
          <p className="mt-1 text-[9.5px] leading-[1.45] text-white/60">
            Maria compared 3 vendors and drafted a reply for review.
          </p>
        </div>
      </div>
      <div className="absolute inset-x-3 bottom-[14%] flex items-center justify-between rounded-full border border-white/10 bg-white/[0.045] px-2.5 py-1.5">
        <span className="truncate text-[9.5px] text-white/60">Talk to Maria...</span>
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#0b0b0f]">
          <Mic className="h-3 w-3" />
        </span>
      </div>
    </div>
  );
}

export function MiniBrowserRelayWindow() {
  return (
    <div className={miniWindowClass}>
      <div className="flex items-center gap-2 pr-3">
        <MiniWindowChrome />
        <span className="mt-3 min-w-0 flex-1 truncate rounded-full bg-white/[0.07] px-2.5 py-1 text-center text-[10px] text-white/55">
          store.example.com/orders
        </span>
        <span className="mt-3 inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-400/30 bg-emerald-400/10 px-2 py-0.5 text-[9.5px] font-medium text-emerald-200">
          <Puzzle className="h-2.5 w-2.5" />
          Paired
        </span>
      </div>
      <div className="px-3.5 pt-4">
        <div className="rounded-[11px] border border-white/10 bg-white/[0.05] p-3">
          <div className="flex items-center justify-between text-[10px] text-white/60">
            <span>Rearvy Browser Relay</span>
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <Check className="h-3 w-3" />
              Active tab
            </span>
          </div>
          <p className="mt-1.5 text-[11px] leading-[1.55] text-white/85">
            Preparing 14 unfulfilled orders from your signed-in Chrome session.
          </p>
          <div className="mt-2.5 flex gap-1.5">
            {["Signed-in tab", "Approval on"].map((label) => (
              <span key={label} className="rounded-full border border-white/12 px-2 py-0.5 text-[9.5px] text-white/60">
                {label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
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
