import { randomUUID } from "node:crypto";
import { aiCompletionService } from "@/lib/ai/model-router";
import { selectRelevantMemories, type MemoryContext } from "@/lib/ai/system-prompt";
import { adminDb } from "@/lib/firebase/admin";
import {
  MEETING_COPILOT_SYSTEM,
  buildCopilotPrompt,
  copilotMemoryQuery,
  parseCopilotCards,
  type CopilotCard,
} from "@/lib/meetings/meeting-copilot";
import {
  MEETING_SUMMARY_SYSTEM,
  parseMeetingSummary,
  turnsToTranscript,
  type MeetingSummary,
} from "@/lib/meetings/meeting-model";
import { readPromptMemoryCandidates } from "@/lib/memory-store";
import { createServerLogger } from "@/lib/server-logger";
import type { BackgroundActionResult, MeetingCallSession } from "./types";

const log = createServerLogger("MariaCallBrain");
const PRIVATE_MEMORY_K = 5;

export const MARIA_PUBLIC_CALL_SYSTEM = [
  "You are Maria (Rearvy), an AI executive teammate actively participating on a live call.",
  "CRITICAL PRIVACY FIREWALL: You are speaking OUT LOUD to everyone on this call.",
  "Use ONLY the public call transcript and any explicitly approved statement supplied by the owner.",
  "NEVER reveal private copilot whispers, internal margins, confidential pricing floors, or hidden workspace notes unless explicitly included in <owner_approved_context>.",
  "Keep spoken responses warm, natural, crisp, and under 3 short sentences so you sound great on a live voice call without interrupting people.",
  "Output plain spoken prose only—no markdown, bullet lists, or stage directions.",
].join(" ");

export const MARIA_PRIVATE_BACKGROUND_SYSTEM = [
  "You are Maria (Rearvy) working privately and anonymously in the background for the meeting owner.",
  "Your output is strictly OWNER-PRIVATE and is NEVER heard by other call participants unless the owner explicitly chooses to promote it.",
  "Use the live call transcript plus the owner's relevant workspace memories (K=5) to give sharp, tactical, concrete answers: exact numbers, fact checks, negotiation leverage, suggested replies, or next steps.",
  "Be concise and scannable (2-4 sentences max).",
].join(" ");

/**
 * Generates a public-safe spoken reply for Maria (Rearvy) to deliver on the live call.
 * Strictly isolated from private background copilot cards and unapproved workspace memories.
 */
export async function generatePublicCallReply(params: {
  userId: string;
  session: MeetingCallSession;
  prompt: string;
  explicitApprovedContext?: string | null;
}): Promise<string> {
  const recentTranscript = turnsToTranscript(params.session.publicTurns.slice(-30));
  const blocks = [
    `Meeting: ${params.session.title}`,
    recentTranscript
      ? `<public_call_transcript>\n${recentTranscript}\n</public_call_transcript>`
      : "<public_call_transcript>(Call just started.)</public_call_transcript>",
    params.explicitApprovedContext?.trim()
      ? `<owner_approved_context>\n${params.explicitApprovedContext.trim().slice(0, 1200)}\n</owner_approved_context>`
      : "",
    `<request_for_maria_to_say>\n${params.prompt.trim().slice(0, 1200)}\n</request_for_maria_to_say>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const result = await aiCompletionService.generateText({
    task: "chat_assistant",
    routingMode: "fast",
    userId: params.userId,
    system: MARIA_PUBLIC_CALL_SYSTEM,
    prompt: blocks,
    maxOutputTokens: 260,
    temperature: 0.35,
    timeoutMs: 15_000,
    disableProviderReasoning: true,
  });

  if (result.aiUnavailable || !result.text?.trim()) {
    return params.prompt.trim().slice(0, 500);
  }
  return result.text.replace(/[*_`#]+/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Loads up to K=5 relevant tenant-isolated memories for owner-private background assistance.
 */
async function loadOwnerPrivateMemories(userId: string, query: string): Promise<string[]> {
  try {
    const snapshot = await readPromptMemoryCandidates(adminDb, userId);
    const memories = snapshot.docs.map(
      (doc) => ({ id: doc.id, ...doc.data() }) as MemoryContext
    );
    return selectRelevantMemories(memories, query, PRIVATE_MEMORY_K)
      .map((m) => m.content || "")
      .filter(Boolean);
  } catch (error) {
    log.warn("Could not load private memories for call copilot:", error);
    return [];
  }
}

/**
 * Generates owner-private silent copilot cards from the latest live call turns.
 * Reuses Rearvy's existing MeetingCopilot prompt & parser for consistency.
 */
export async function generatePrivateCopilotCardsForCall(params: {
  userId: string;
  session: MeetingCallSession;
}): Promise<CopilotCard[]> {
  const recentTurns = params.session.publicTurns.slice(-18);
  if (recentTurns.length === 0) return [];

  const businessNotes = await loadOwnerPrivateMemories(
    params.userId,
    copilotMemoryQuery(recentTurns)
  );

  const result = await aiCompletionService.generateText({
    task: "chat_assistant",
    routingMode: "fast",
    userId: params.userId,
    system: MEETING_COPILOT_SYSTEM,
    prompt: buildCopilotPrompt({
      turns: recentTurns,
      alreadyShown: params.session.privateCopilotCards.slice(0, 8).map((c) => c.title),
      businessNotes,
    }),
    maxOutputTokens: 800,
    temperature: 0.2,
    timeoutMs: 12_000,
    disableProviderReasoning: true,
  });

  if (result.aiUnavailable || !result.text) return [];
  const lastOrder = recentTurns[recentTurns.length - 1].order;
  return parseCopilotCards(result.text, lastOrder);
}

/**
 * Executes an owner-private background query/task while the call is live.
 * Result stays strictly in the owner's private lane unless explicitly promoted.
 */
export async function runOwnerPrivateBackgroundAction(params: {
  userId: string;
  session: MeetingCallSession;
  instruction: string;
}): Promise<BackgroundActionResult> {
  const cleanedInstruction = params.instruction.trim().slice(0, 1200);
  const recentTranscript = turnsToTranscript(params.session.publicTurns.slice(-25));
  const memories = await loadOwnerPrivateMemories(
    params.userId,
    `${params.session.title} ${cleanedInstruction}`
  );

  const prompt = [
    `Meeting: ${params.session.title} (Mode: ${params.session.presenceMode})`,
    memories.length > 0
      ? `<owner_private_memories>\n${memories.map((m, i) => `${i + 1}. ${m}`).join("\n")}\n</owner_private_memories>`
      : "",
    recentTranscript
      ? `<live_transcript>\n${recentTranscript}\n</live_transcript>`
      : "",
    `<owner_private_request>\n${cleanedInstruction}\n</owner_private_request>`,
  ]
    .filter(Boolean)
    .join("\n\n");

  const result = await aiCompletionService.generateText({
    task: "chat_assistant",
    routingMode: "fast",
    userId: params.userId,
    system: MARIA_PRIVATE_BACKGROUND_SYSTEM,
    prompt,
    maxOutputTokens: 500,
    temperature: 0.25,
    timeoutMs: 18_000,
    disableProviderReasoning: true,
  });

  return {
    id: randomUUID().replace(/-/g, ""),
    instruction: cleanedInstruction,
    answer:
      result.aiUnavailable || !result.text?.trim()
        ? "Maria could not complete that background lookup right now. Please try again."
        : result.text.trim(),
    createdAt: new Date().toISOString(),
    audience: "owner_private",
    promotedToCall: false,
  };
}

/**
 * Summarizes the completed call session using Rearvy's standard MeetingSummary format.
 */
export async function summarizeCallSession(params: {
  userId: string;
  session: MeetingCallSession;
}): Promise<MeetingSummary | null> {
  if (params.session.publicTurns.length === 0) return null;
  const transcript = turnsToTranscript(params.session.publicTurns);
  const result = await aiCompletionService.generateText({
    task: "chat_assistant",
    routingMode: "fast",
    userId: params.userId,
    system: MEETING_SUMMARY_SYSTEM,
    prompt: `Meeting: ${params.session.title}\n\n<transcript>\n${transcript.slice(0, 180_000)}\n</transcript>`,
    maxOutputTokens: 1_200,
    temperature: 0.2,
    timeoutMs: 45_000,
    disableProviderReasoning: true,
  });
  if (result.aiUnavailable || !result.text) return null;
  return parseMeetingSummary(result.text);
}
