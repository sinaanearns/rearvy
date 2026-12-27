"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Download, Monitor, Video, Wallet } from "lucide-react";
import { SlaveAvatar } from "@/components/work/slaves/slave-avatar";
import { BrandLogo } from "../brand-logo";
import styles from "./maria-slideshow.module.css";

const stages = ["Connected channels", "Credit request", "Free alternatives", "Creating videos", "Review and publish", "Six-hour results"] as const;
const durations = [3500, 4500, 4000, 4000, 4000, 6000];
const card = "rounded-xl border border-white/10 bg-white/[0.035] p-3";
const action = "rounded-full bg-[#2f6bed] px-3 py-1.5 text-[10px] font-medium text-white focus-visible:outline-2 focus-visible:outline-white";

/** A looping, illustrative campaign; never connects accounts or executes purchases or uploads. */
export function SlavePromotionDemo() {
  const root = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(0);
  const [visible, setVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(true);
  const [documentVisible, setDocumentVisible] = useState(true);

  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const motion = () => setReducedMotion(preference.matches);
    const visibility = () => setDocumentVisible(!document.hidden);
    motion(); visibility();
    preference.addEventListener("change", motion);
    document.addEventListener("visibilitychange", visibility);
    const observer = new window.IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.25 });
    if (root.current) observer.observe(root.current);
    return () => {
      observer.disconnect();
      preference.removeEventListener("change", motion);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);

  useEffect(() => {
    if (!visible || reducedMotion || !documentVisible) return;
    const timer = window.setTimeout(() => setStage(current => (current + 1) % stages.length), durations[stage]);
    return () => window.clearTimeout(timer);
  }, [stage, visible, reducedMotion, documentVisible]);

  return (
    <div ref={root} role="region" aria-label="Illustrative brand promotion demo" className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-hidden p-3 sm:p-4" aria-live="off">
        <div className="mb-3 flex items-center justify-between gap-2 text-[9px] text-white/40"><span>Illustrative campaign · sample accounts & results</span><span className="shrink-0">{stage + 1} / 6</span></div>
        <div key={stage} className={`${styles.scene} space-y-3 text-[11px] leading-[1.6]`} data-promotion-stage={stage}>
          {stage === 0 && <>
            <p className="ml-auto max-w-[96%] rounded-[14px] bg-[#e5e5e5] px-3 py-2 text-[#171717]">Promote Rearvy. Create and publish videos on our channels, run campaigns up to $2,500, and bring in leads. Ask before buying AI credits.</p>
            <Reply>I&apos;m on it. I&apos;ll create the content, publish it, and track the campaign.</Reply>
            <Channels />
            <p className="flex items-center gap-2 text-white/50"><Check className="h-3 w-3 text-[#7de7c7]" />Brand assets loaded. Starting production.</p>
          </>}
          {stage === 1 && <>
            <Reply>Higgsfield has 0 credits left. Should I buy more, or find an alternative?</Reply>
            <div className={card}>
              <p className="flex items-center gap-2 text-white/80"><Wallet className="h-4 w-4 text-[#69d7ff]" />AI wallet<span className="ml-auto font-medium">$3,000</span></p>
              <p className="mt-1 flex items-center gap-1.5 text-[10px] text-white/40"><BrandLogo name="MetaMask" className="h-3.5 w-3.5" />MetaMask connected · demo balance</p>
              <p className="mt-3 flex justify-between text-white/60"><span className="flex items-center gap-1.5"><BrandLogo name="Higgsfield" className="h-3.5 w-3.5" />Higgsfield</span><span className="text-amber-200">0 credits</span></p>
            </div>
            <div className="flex flex-wrap items-center gap-2"><span className="rounded-full border border-white/15 px-3 py-1.5 text-[10px] text-white/40">Buy credits · awaiting approval</span><button type="button" className={action} onClick={() => setStage(2)}>Find alternative</button></div>
            <p className="text-[10px] text-white/40">No purchase approved. Looking for a free route.</p>
          </>}
          {stage === 2 && <>
            <p className="ml-auto w-fit rounded-[14px] bg-[#e5e5e5] px-3 py-2 text-[#171717]">Find an alternative.</p>
            <Reply>I found two routes. The desktop option keeps generation off your credit balance.</Reply>
            <div className={`${card} text-white/60`}><p className="flex items-center gap-2 font-medium text-white/85"><BrandLogo name="Hugging Face" />Hugging Face Spaces</p><p className="mt-1 text-[10px]">Free hosted demos · limited quota, availability varies</p></div>
            <button type="button" onClick={() => setStage(3)} className={`${card} w-full border-[#69d7ff]/35 text-left focus-visible:outline-2 focus-visible:outline-white`}>
              <p className="flex flex-wrap items-center gap-2 font-medium"><Monitor className="h-3.5 w-3.5 text-[#69d7ff]" />Generate on your desktop<span className="rounded-full bg-[#69d7ff]/15 px-2 py-0.5 text-[9px] text-[#8ae1ff]">Recommended</span></p>
              <p className="mt-1 text-[10px] text-white/50">FLUX images + Wan video · GitHub · no API credits</p>
              <p className="mt-1 text-[9px] text-white/35">Uses your computer&apos;s GPU and electricity</p>
            </button>
          </>}
          {stage === 3 && <>
            <Reply>I&apos;m setting up the local tools and turning Rearvy&apos;s brand assets into videos.</Reply>
            <div className={card}>
              <p className="flex items-center gap-2 text-white/70"><BrandLogo name="GitHub" className="h-3.5 w-3.5" />FLUX.1 schnell + Wan2.2<Check className="ml-auto h-3 w-3 text-[#7de7c7]" /></p>
              <p className="mt-2 flex items-center gap-2 text-[10px] text-white/40"><Download className="h-3 w-3" />Downloaded · running on desktop</p>
              <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10"><div className={`h-full origin-left rounded-full bg-[#69d7ff] ${styles.progress}`} /></div>
            </div>
            <Clips />
            <p className="text-[10px] text-white/45">Generating clips, captions, and channel-ready exports.</p>
          </>}
          {stage === 4 && <>
            <Reply>I watched every clip, checked the captions, and sent you the previews. Publishing to your authorized channels now.</Reply>
            <Clips reviewed />
            <div className={card}><p className="flex items-center gap-2 text-white/85"><Check className="h-3.5 w-3.5 text-[#7de7c7]" />Previews shared with you</p><p className="mt-2 text-[10px] text-white/45">No reply yet. Continuing within your publishing instructions.</p></div>
            <p className="flex items-center gap-2 text-[10px] text-[#8ae1ff]"><BrandLogo name="YouTube" className="h-3.5 w-3.5" /><BrandLogo name="Instagram" className="h-3.5 w-3.5" />Uploading videos and launching the campaign</p>
          </>}
          {stage === 5 && <>
            <Reply>Six hours done. Videos published, campaigns running, and leads delivered. Here&apos;s the campaign report.</Reply>
            <div className={card}>
              <p className="mb-3 flex items-center justify-between text-white/85"><span className="font-medium">6-hour campaign report</span><span className="text-[9px] text-white/40">Sample results</span></p>
              <div className="grid grid-cols-2 gap-x-3 gap-y-3">
                <Metric value="$2,480" label="Spent · under $2,500" />
                <Metric value="5,000" label="Leads collected" />
                <Metric value="100K" label="Instagram watch hours" icon={<BrandLogo name="Instagram" className="h-3 w-3" />} />
                <Metric value="15K" label="YouTube watch hours" icon={<BrandLogo name="YouTube" className="h-3 w-3" />} />
                <Metric value="50" label="Gmail outreach emails" icon={<BrandLogo name="Gmail" className="h-3 w-3" />} />
                <Metric value="$520" label="AI wallet remaining" icon={<Wallet className="h-3 w-3" />} />
              </div>
            </div>
            <p className="text-[9px] text-white/40">Illustrative figures, not measured results or a performance guarantee.</p>
          </>}
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-center gap-1 border-t border-white/[0.06] py-2" aria-label="Campaign stages">
        {stages.map((label, index) => <button key={label} type="button" aria-label={`Show ${label}`} aria-current={stage === index ? "step" : undefined} onClick={() => setStage(index)} className="flex h-6 w-6 items-center justify-center rounded-full hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-white"><span className={`h-1.5 w-1.5 rounded-full ${stage === index ? "bg-[#69d7ff]" : "bg-white/25"}`} /></button>)}
      </div>
    </div>
  );
}

function Reply({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-2"><SlaveAvatar name="New employee" seed="homepage-worker-60" size={20} /><p className="min-w-0 text-white/85">{children}</p></div>;
}

function Channels() {
  return <div className={`${card} space-y-2 text-[10px] text-white/70`}>
    <p className="flex items-center gap-2"><BrandLogo name="YouTube" className="h-4 w-4" />Rearvy <span className="ml-auto text-white/35">YouTube</span></p>
    <p className="flex items-center gap-2"><BrandLogo name="Instagram" className="h-4 w-4" />@rearvy <span className="ml-auto text-white/35">Instagram</span></p>
    <p className="flex items-center gap-2"><BrandLogo name="Gmail" className="h-4 w-4" />Brand outreach <span className="ml-auto text-white/35">Gmail</span></p>
  </div>;
}

function Clips({ reviewed = false }: { reviewed?: boolean }) {
  return <div className="grid grid-cols-3 gap-2">{["Meet Rearvy", "Work, delegated", "Your AI team"].map((title, index) => <div key={title} className="overflow-hidden rounded-lg border border-white/10"><div className={`flex h-14 items-center justify-center bg-gradient-to-br ${index === 1 ? "from-indigo-500/30 to-cyan-300/10" : "from-sky-400/30 to-blue-700/20"}`}><Video className="h-5 w-5 text-white/60" /></div><div className="p-2"><p className="truncate text-[9px] text-white/75">{title}</p><p className="mt-1 text-[8px] text-[#7de7c7]">{reviewed ? "Reviewed ✓" : "Rendering…"}</p></div></div>)}</div>;
}

function Metric({ value, label, icon }: { value: string; label: string; icon?: ReactNode }) {
  return <div><p className="text-[18px] font-semibold leading-6 text-white">{value}</p><p className="mt-1 flex items-center gap-1 text-[9px] leading-4 text-white/45">{icon}{label}</p></div>;
}
