import type { ReactNode } from "react";
import { BrandLogo } from "../brand-logo";
import {
  ArrowUp,
  Monitor,
  Plus,
  AlertTriangle,
  Music2,
  Pause,
  SkipBack,
  SkipForward,
  Brain,
  MessageSquare,
  Keyboard,
  Mic,
  ChevronDown,
  Square,
} from "lucide-react";

import { SlaveAvatar } from "@/components/work/slaves/slave-avatar";

import { GlobeOrb } from "@/app/dictation-overlay/notch/globe-orb";
import notchStyles from "@/app/dictation-overlay/notch/notch.module.css";

import { MariaSlideshow } from "./maria-slideshow";
import { SlavePromotionDemo } from "./slave-promotion-demo";


/*
 * Homepage scene artwork renders on the server. Interactive playback lives
 * in MariaSlideshow; decorative CSS motion respects reduced motion.
 */

function VoiceBars() {
  return (
    <span className="rearvy-sky-voice" aria-hidden>
      {[0, 1, 2, 3, 4].map((bar) => (
        <span key={bar} />
      ))}
    </span>
  );
}

/** Static preview of Maria's current horizontal activity island, using her real globe. */
export function MariaVoiceMock() {
  return (
    <div className="absolute inset-0 flex flex-col items-center" aria-hidden="true">
      <div className={`${notchStyles.shell} w-[88%]! max-w-[450px] text-[#050608]`}>
        <svg className={notchStyles.shoulderLeft} viewBox="0 0 18 18">
          <path d="M0 0H18V18A18 18 0 0 0 0 0Z" fill="currentColor" />
        </svg>
        <svg className={notchStyles.shoulderRight} viewBox="0 0 18 18">
          <path d="M0 0H18V18A18 18 0 0 0 0 0Z" fill="currentColor" />
        </svg>
        <div className={notchStyles.surface}>
          <div className="flex h-14 items-center gap-2 px-4 sm:px-5">
            <GlobeOrb size={24} state="speaking" />
            <span className="min-w-0 flex-1 truncate px-1 text-[13px] font-medium text-white/90">Maria is speaking</span>
            <VoiceBars />
            <ChevronDown className="h-3.5 w-3.5 text-white/45" />
            <Mic className="ml-1 h-4 w-4 text-white/65" />
          </div>
          <div className="px-4 pb-5 sm:px-5">
            <p className="text-[13px] leading-5 text-white/60">How did the store do yesterday?</p>
            <p className="mt-2 text-[13px] leading-6 text-white/90">
              You made $4,120 from 38 orders. Two refunds need your review, so I&apos;ve put them in Rearvy chat for your approval.
            </p>
            <span className="mt-4 inline-flex h-[30px] items-center gap-1.5 rounded-full bg-white/10 px-3.5 text-[12px] font-medium text-white/85">
              <Square className="h-2.5 w-2.5" fill="currentColor" /> Stop Maria
            </span>
            <p className="mt-3 text-[10.5px] leading-5 text-white/35">Say “Bye Maria” to close</p>
          </div>
        </div>
      </div>

      <div className="mx-6 mt-auto mb-8 w-[calc(100%_-_3rem)] max-w-[390px] sm:mb-10">
        <p className="mb-3 text-center text-[13px] text-white/85">Click the globe to talk to Maria</p>
        <div className="flex h-14 items-center gap-2 rounded-[20px] bg-[#050608] px-5 text-white shadow-[0_12px_32px_rgba(0,0,0,0.24)]">
          <GlobeOrb size={22} />
          <span className="min-w-0 flex-1 truncate text-[13px] text-white/60">Ready when you are.</span>
          <Mic className="h-4 w-4 shrink-0 text-white/75" />
          <Brain className="h-4 w-4 shrink-0 text-white/75" />
          <MessageSquare className="h-4 w-4 shrink-0 text-white/75" />
        </div>
        <p className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-[12px] text-white/85">
          <Keyboard className="mr-1 h-3.5 w-3.5 text-white/60" /> Hold
          <kbd className="rounded-[6px] bg-black/25 px-1.5 py-0.5 font-sans text-[11px]">Ctrl</kbd>+
          <kbd className="rounded-[6px] bg-black/25 px-1.5 py-0.5 font-sans text-[11px]">Win</kbd>
          to dictate into any app
        </p>
      </div>
    </div>
  );
}

/** A task in the real Employees workspace, framed with Maria's black-on-sky treatment. */
export function SlavesMock() {
  return (
    <div className="absolute inset-x-[6%] top-0 bottom-[7%] flex flex-col overflow-hidden rounded-b-[26px] border-x border-b border-white/10 bg-[#050608] text-white shadow-[0_18px_40px_rgba(0,0,0,0.25)]">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/[0.08] px-3">
        <span className="inline-flex items-center gap-1.5 rounded-[8px] border border-white/15 px-2 py-1 text-[10px]"><Plus className="h-3 w-3" />New Chat</span>
        <span className="flex gap-3 rounded-[8px] bg-white/5 px-3 py-1.5 text-[10px]"><span>Chat</span><span className="text-white/40">Apps</span></span>
        <span className="text-[9px] text-white/35">Example task</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="hidden w-[108px] shrink-0 border-r border-white/[0.08] bg-white/[0.015] py-3 sm:block">
          <p className="flex items-center justify-between px-3 text-[11px] font-medium">Employees <Plus className="h-3 w-3 text-white/40" /></p>
          {[{ name: "Rearvy", seed: "homepage-rearvy", active: false }, { name: "New employee", seed: "homepage-worker-60", active: true }].map(worker => (
            <div key={worker.name} className={`mt-3 flex items-center gap-2 px-2 py-2 ${worker.active ? "rounded-r-[10px] bg-white/[0.06]" : ""}`}>
              <SlaveAvatar name={worker.name} seed={worker.seed} size={22} />
              <div className="min-w-0"><p className="truncate text-[10px]">{worker.name}</p><p className="mt-0.5 text-[9px] text-white/40">{worker.active ? "Working" : "Ready"}</p></div>
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-12 shrink-0 items-center gap-2 border-b border-white/[0.08] px-3">
            <SlaveAvatar name="New employee" seed="homepage-worker-60" size={26} />
            <div><p className="text-[12px] font-medium">New employee</p><p className="mt-0.5 flex items-center gap-1 text-[9px] text-white/45"><span className="h-1 w-1 rounded-full bg-[#69d7ff]" />Working on your task</p></div>
            <Monitor className="ml-auto h-3.5 w-3.5 text-white/40" />
          </div>
          <SlavePromotionDemo />
          <div className="shrink-0 border-t border-white/[0.08] px-3 pb-3 pt-2">
            <div className="flex items-center justify-between rounded-[12px] border border-emerald-400/25 px-3 py-2 text-[10px] text-white/35">Message New employee…<ArrowUp className="h-3.5 w-3.5" /></div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Shares the current Maria silhouette across all three homepage examples. */
function MariaExamplePanel({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={`${notchStyles.shell} mx-auto w-[88%]! max-w-[450px] text-[#050608]`} aria-hidden="true">
      <svg className={notchStyles.shoulderLeft} viewBox="0 0 18 18"><path d="M0 0H18V18A18 18 0 0 0 0 0Z" fill="currentColor" /></svg>
      <svg className={notchStyles.shoulderRight} viewBox="0 0 18 18"><path d="M0 0H18V18A18 18 0 0 0 0 0Z" fill="currentColor" /></svg>
      <div className={notchStyles.surface}>
        <div className="flex h-14 items-center gap-2 px-4 sm:px-5">
          <GlobeOrb size={24} />
          <span className="min-w-0 flex-1 truncate text-[13px] text-white/90">{label}</span>
          <ChevronDown className="h-3.5 w-3.5 text-white/45" />
        </div>
        <div className="px-4 pb-5 sm:px-5">{children}</div>
      </div>
    </div>
  );
}

function MariaMeetingMock() {
  return (
    <div className="absolute inset-0">
      <MariaExamplePanel label="Transcribing your Zoom meeting">
        <p className="flex items-center gap-2 text-[11px] text-white/50"><span className="h-1.5 w-1.5 rounded-full bg-red-400" />Live transcript <span className="ml-auto">04:32</span></p>
        <p className="mt-4 text-[13px] leading-6 text-white/90">“Let&apos;s send the proposal today and move the client review to Friday.”</p>
        <p className="mt-3 flex items-center gap-2 text-[11px] text-white/45"><VoiceBars />Listening to the meeting</p>
      </MariaExamplePanel>
      <div className="absolute inset-x-[8%] bottom-8 rounded-[20px] border border-white/15 bg-[#181b20] p-4 text-white shadow-xl sm:inset-x-[12%]">
        <p className="flex items-center gap-2 text-[12px] text-white/60"><BrandLogo name="Zoom" />Zoom · Client review <span className="ml-auto text-[10px]">Example meeting</span></p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          {["You", "Client"].map(name => <div key={name} className="flex h-20 flex-col items-center justify-center gap-2 rounded-[12px] bg-white/5 sm:h-24"><span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-[13px]">{name[0]}</span><span className="text-[11px] text-white/70">{name}</span></div>)}
        </div>
        <p className="mt-3 text-[11px] leading-5 text-white/45">Maria captures the conversation while you stay in the meeting.</p>
      </div>
    </div>
  );
}

function MusicPlayer() {
  return (
    <div className="absolute inset-x-[12%] bottom-10 rounded-[20px] bg-[#050608] p-4 text-white shadow-xl" aria-hidden="true">
      <div className="flex items-center gap-3"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-[#5aa0ee]/20"><Music2 className="h-5 w-5 text-[#bfeeff]" /></span><div><p className="text-[13px]">Afternoon focus</p><p className="mt-1 text-[11px] text-white/45">Your music is playing</p></div></div>
      <div className="mt-4 flex items-center justify-center gap-6 text-white/75"><SkipBack className="h-4 w-4" /><Pause className="h-4 w-4" /><SkipForward className="h-4 w-4" /></div>
    </div>
  );
}

function MariaMusicMock({ alert = false }: { alert?: boolean }) {
  return (
    <div className="absolute inset-0">
      <MariaExamplePanel label={alert ? "Your website needs attention" : "Music is playing"}>
        {alert ? <>
          <p className="flex items-start gap-2 text-[14px] font-medium text-white"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />Your website is down</p>
          <p className="mt-3 text-[12px] leading-6 text-white/60">Your connected website isn&apos;t responding. Let Maria investigate and help fix it.</p>
          <span className="mt-4 inline-flex h-[30px] items-center rounded-full bg-[#2f6bed] px-4 text-[13px] font-semibold text-white">Fix it</span>
          <p className="mt-3 text-[10px] text-white/35">Example alert from a connected website</p>
        </> : <p className="text-[13px] leading-6 text-white/60">Stay in your flow. Maria keeps your music controls close by.</p>}
      </MariaExamplePanel>
    </div>
  );
}

export function MariaSlideshowMock() {
  return <MariaSlideshow slides={[
    { title: "Talk to Maria", content: <MariaVoiceMock /> },
    { title: "Zoom transcription", content: <MariaMeetingMock /> },
    { title: "Music and website alerts", content: <MariaMusicMock />, alert: <MariaMusicMock alert />, persistent: <MusicPlayer /> },
  ]} />;
}
