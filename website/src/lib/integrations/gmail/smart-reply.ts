import { generateText } from "ai";
import { resolveModelForChat, buildNoModelConfiguredMessage } from "@/lib/ai/model-router";
import { createServerLogger } from "@/lib/server-logger";
import {
  ApiUsageBudgetExceededError,
  currentApiUsageMeter,
} from "@/lib/developer/api-usage-meter";

/** Three brief drafts; also the bound the public API reserves for this call. */
const SMART_REPLY_MAX_OUTPUT_TOKENS = 1_024;

const log = createServerLogger("Email:SmartReply");

export interface SmartReplyCandidate {
  subject: string;
  body: string;
  tone: "professional" | "casual" | "urgent";
}

/**
 * Generates 3 email reply candidates using the AI model router.
 * Candidates are strictly drafts — they are never sent automatically.
 */
export async function generateSmartReplies(params: {
  userId: string;
  incomingSubject: string;
  incomingBody: string;
  senderName?: string;
  isDesktopApp?: boolean;
}): Promise<SmartReplyCandidate[]> {
  const { incomingSubject, incomingBody, senderName = "Sender", isDesktopApp = false } = params;

  log.info(`Generating replies for subject: "${incomingSubject}"`);

  const routed = await resolveModelForChat({
    task: "email_draft",
    routingMode: "fast",
    isDesktopApp,
  });

  if (!routed.model) {
    throw new Error(buildNoModelConfiguredMessage());
  }

  const prompt = [
    `You are Rearvy's Email Assistant. Generate exactly three short reply drafts to the email below.`,
    `---`,
    `FROM: ${senderName}`,
    `SUBJECT: ${incomingSubject}`,
    `BODY:`,
    incomingBody.substring(0, 1500),
    `---`,
    `REQUIREMENTS:`,
    `- Output a valid JSON array of objects conforming to the schema below. Do not wrap the JSON in markdown formatting blocks or include any extra text.`,
    `- Schema: Array<{ subject: string, body: string, tone: 'professional' | 'casual' | 'urgent' }>`,
    `- Output exactly 3 objects with distinct tones.`,
    `- Keep bodies extremely brief (2-4 sentences max).`,
  ].join("\n");

  try {
    // Inside a public API request this call reserves its worst case first and
    // is then billed to that request at the serving model's price.
    const usageMeter = currentApiUsageMeter();
    const settle = usageMeter?.reserveModelCall({
      prompt,
      maxOutputTokens: SMART_REPLY_MAX_OUTPUT_TOKENS,
    });
    let costMicrousd = 0;
    let generation: Awaited<ReturnType<typeof generateText>>;
    try {
      generation = await generateText({
        model: routed.model,
        prompt,
        maxOutputTokens: SMART_REPLY_MAX_OUTPUT_TOKENS,
      });
      costMicrousd =
        usageMeter?.modelCallCost(
          routed.decision.providerModel,
          generation.totalUsage ?? generation.usage
        ) ?? 0;
    } finally {
      settle?.(costMicrousd);
    }
    const { text } = generation;

    // Clean any markdown formatting wrap if LLM fails to output raw JSON
    const jsonText = text.replace(/^```json\s*/i, "").replace(/```\s*$/, "").trim();
    const candidates = JSON.parse(jsonText) as SmartReplyCandidate[];

    log.info(`Smart replies generated successfully.`);
    return candidates;
  } catch (error) {
    // Running out of the request's credit is not a generation failure: let
    // the caller see it instead of three canned drafts.
    if (error instanceof ApiUsageBudgetExceededError) throw error;
    log.error("Failed to generate smart replies", error);
    // Return hardcoded default candidates on failure
    const subject = incomingSubject.startsWith("Re:") ? incomingSubject : `Re: ${incomingSubject}`;
    return [
      {
        subject,
        body: "Thank you for the message. I will review and get back to you shortly.",
        tone: "professional",
      },
      {
        subject,
        body: "Thanks! Got it. Talk to you soon.",
        tone: "casual",
      },
      {
        subject,
        body: "Received. I am looking into this right now and will update you ASAP.",
        tone: "urgent",
      },
    ];
  }
}
