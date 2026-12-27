import type { ReactNode } from "react";
import { ArrowUp, Brain, Check, MessageSquare, Sparkles } from "lucide-react";
import { GlobeOrb } from "@/app/dictation-overlay/notch/globe-orb";
import { MariaSlideshow, type MariaSlide } from "../home/maria-slideshow";

/** Illustrates remembered preferences without saving real data or running tools. */
function LearningWorkspace({ status, children, memory }: {
  status: string;
  children: ReactNode;
  memory: ReactNode;
}) {
  return (
    <div className="absolute inset-x-3 inset-y-3 flex min-h-0 flex-col overflow-hidden rounded-[24px] bg-[#050607] text-[12px] leading-[1.6] text-white sm:inset-x-8 sm:inset-y-5">
      <div className="flex shrink-0 items-center gap-3 border-b border-white/[0.08] px-4 py-4 sm:px-5">
        <GlobeOrb size={28} />
        <div className="min-w-0 flex-1"><p className="font-medium">Rearvy</p><p className="flex items-center gap-1.5 text-[10px] text-white/50"><span className="h-1 w-1 rounded-full bg-[#69d7ff]" />{status}</p></div>
        <Brain className="h-4 w-4 shrink-0 text-[#8ae1ff]" aria-hidden />
      </div>
      <div className="min-h-0 flex-1 space-y-4 px-4 py-4 sm:px-5">
        <p className="text-[9px] text-white/35">Example conversation · Learning in action</p>
        {children}
      </div>
      <div className="mx-4 mb-3 shrink-0 rounded-xl border border-[#69d7ff]/20 bg-[#69d7ff]/[0.06] p-3 sm:mx-5">
        <p className="mb-1 flex items-center gap-1.5 text-[10px] text-[#8ae1ff]"><Brain className="h-3 w-3" aria-hidden />Workspace memory</p>
        <div className="text-[10px] leading-5 text-white/65">{memory}</div>
      </div>
      <div className="flex shrink-0 items-center gap-2 border-t border-white/[0.08] px-4 py-3 text-[10px] text-white/35 sm:px-5">
        <MessageSquare className="h-3.5 w-3.5" aria-hidden /><span className="flex-1">Give Rearvy the next task…</span><ArrowUp className="h-3.5 w-3.5" aria-hidden />
      </div>
    </div>
  );
}

function UserMessage({ children }: { children: ReactNode }) {
  return <p className="ml-auto max-w-[92%] rounded-[16px] rounded-br-[5px] bg-[#e5e5e5] px-3 py-2.5 text-[#171717]">{children}</p>;
}

function RearvyMessage({ children }: { children: ReactNode }) {
  return <div className="flex items-start gap-2"><GlobeOrb size={20} /><div className="min-w-0 flex-1 text-white/85">{children}</div></div>;
}

const skillsSlides: readonly MariaSlide[] = [
  { title: "Pick up a preference", content: <LearningWorkspace status="Listening to your feedback" memory="Learning your brand’s voice from this conversation.">
    <UserMessage>This is too formal. Keep our social posts short and conversational. No hashtags.</UserMessage>
    <RearvyMessage><p>Got it. I&apos;ll keep the same voice for your next posts.</p><p className="mt-2 text-white/50">Here&apos;s the new version:</p><p className="mt-2 rounded-xl bg-white/[0.045] p-3">Your day is busy. Let Rearvy take a few things off your hands.</p></RearvyMessage>
  </LearningWorkspace> },
  { title: "Remember your style", content: <LearningWorkspace status="Connecting the dots" memory="Short posts · Conversational tone · No hashtags">
    <RearvyMessage><p>I&apos;ve picked up how you like your brand to sound.</p></RearvyMessage>
    <div className="ml-7 rounded-xl border border-white/10 bg-white/[0.035] p-3">
      <p className="flex items-center gap-2 font-medium"><Sparkles className="h-4 w-4 text-[#8ae1ff]" aria-hidden />Your brand voice</p>
      <p className="mt-2 text-white/60">Brief, friendly, and direct. Use everyday language and keep the focus on what the customer gains.</p>
      <p className="mt-3 flex items-center gap-1.5 text-[10px] text-[#7de7c7]"><Check className="h-3 w-3" aria-hidden />Remembered for the next task</p>
    </div>
  </LearningWorkspace> },
  { title: "Use it on the next task", content: <LearningWorkspace status="Applying what it learned" memory="Your brand voice applied automatically to this task.">
    <UserMessage>Create a post for our new voice assistant.</UserMessage>
    <RearvyMessage><p>Already using your style. Short, conversational, and no hashtags.</p><p className="mt-3 rounded-xl bg-white/[0.045] p-3">Meet Maria. Say what you need, and keep moving. Your work has a voice now.</p></RearvyMessage>
    <p className="ml-7 text-[10px] text-white/45">You didn&apos;t need to repeat your preferences.</p>
  </LearningWorkspace> },
  { title: "Get better with every task", content: <LearningWorkspace status="Ready for what’s next" memory="Brand voice refined · Feedback remembered · Ready to reuse">
    <UserMessage>That&apos;s much better. Use this style for the launch.</UserMessage>
    <RearvyMessage><p>I&apos;ll carry it through the launch content.</p><p className="mt-2 text-white/55">Each completed task and correction gives me more useful context for the next one.</p></RearvyMessage>
    <div className="ml-7 flex items-center gap-2 rounded-xl bg-[#7de7c7]/[0.07] px-3 py-2.5 text-[11px] text-[#98eed4]"><Check className="h-3.5 w-3.5 shrink-0" aria-hidden />Your feedback becomes better work.</div>
  </LearningWorkspace> },
];

export function SkillsWorkflowExample() {
  return <MariaSlideshow label="Rearvy learning in action" controlName="learning" slides={skillsSlides} />;
}
