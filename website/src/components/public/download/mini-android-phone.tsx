import Image from "next/image";
import { ArrowUp, Check, Menu, Mic, Plus, SquarePen } from "lucide-react";
import { AnimatedPreview } from "./animated-preview";

const request = "Prep me for my call with Maya";

export function MiniAndroidPhone() {
  return (
    <AnimatedPreview name="chat" className="android-chat absolute inset-x-[20%] bottom-[-8%] top-[10%] overflow-hidden rounded-t-[1.6em] border border-white/[0.14] bg-[#141418]/95 text-white shadow-[0_24px_60px_rgba(12,10,48,0.45)] sm:inset-x-[23%]">
      <div className="flex items-center justify-between border-b border-white/10 px-[1.1em] py-[0.9em] font-semibold">
        <Menu size="1.2em" /> Rearvy Chat <SquarePen size="1.2em" />
      </div>
      <div className="px-[1em] pt-[1.15em]">
        <div className="chat-question ml-auto w-fit rounded-[1.2em] rounded-br-[0.3em] bg-white/10 px-[1em] py-[0.65em]">{request}</div>
        <div className="chat-sources mt-[1.25em] flex items-center gap-[0.55em] text-white/75">
          <Image src="/brands/google-calendar.svg" alt="" width={16} height={16} className="size-[1.15em]" />
          Calendar
          <Image src="/brands/gmail.svg" alt="" width={16} height={16} className="ml-[0.35em] size-[1.15em]" />
          Gmail
          <Check className="chat-answer text-emerald-300" size="1.1em" />
        </div>
        <div className="chat-answer mt-[0.8em] rounded-[1em] border border-white/10 bg-white/[0.05] p-[1em]">
          <p className="text-[0.9em] text-white/65">Today · 10:00 AM</p>
          <p className="mt-[0.2em] text-[1.15em] font-semibold">Launch review with Maya</p>
          <p className="mt-[0.55em] text-white/85">Maya approved the designs. Confirm the launch date and final budget.</p>
        </div>
        <p className="chat-followup mt-[0.9em]">Want me to draft an agenda?</p>
      </div>
      <div className="absolute inset-x-[0.9em] bottom-[13%] flex items-center gap-[0.6em] rounded-full border border-white/10 bg-white/[0.045] p-[0.45em] pl-[0.8em]">
        <Plus size="1.1em" />
        <div className="relative flex-1 text-[0.91em]">
          <span className="chat-placeholder text-white/55">Message Rearvy</span>
          <span className="chat-typing absolute left-0 top-0 whitespace-nowrap">{request}</span>
        </div>
        <span className="relative grid size-[1.9em] place-items-center rounded-full bg-white text-black">
          <Mic className="chat-placeholder" size="1.1em" />
          <ArrowUp className="chat-typing absolute" size="1.2em" />
        </span>
      </div>
    </AnimatedPreview>
  );
}
