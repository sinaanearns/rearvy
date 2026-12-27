import { tool } from "ai";
import { z } from "zod";

import { aiCompletionService } from "@/lib/ai/model-router";
import type { DeckProgress, PresentationModel } from "@/lib/presentations/generate";
import { chooseTemplate, isTemplateId, templateCatalog, type Motion } from "@/lib/presentations/templates";
import type { OutlineSection, PresentationDirection, PresentationSource, Slide } from "@/lib/presentations/types";
import { coerceDeck } from "@/lib/presentations/grounding";
import { runDeck, runOutline, runRevise, type PresentationResult } from "@/lib/presentations/service";
import {
  deckSchema,
  PRESENTATION_DIRECTIONS,
  PRESENTATION_FORMATS,
  PRESENTATION_GOALS,
  type PresentationBrief,
} from "@/lib/presentations/types";
import { createServerLogger } from "@/lib/server-logger";
import type { ToolContext } from "../types";

const log = createServerLogger("PresentationTool");

const PRESENTATION_PROVIDER_ORDER: Array<"nvidia" | "openrouter" | null> = ["nvidia", "openrouter", null];

/** Adapts Rearvy's model router to the small interface the presentation module needs. */
export function presentationModelFor(ctx: Pick<ToolContext, "userId" | "projectId" | "chatId">): PresentationModel {
  return {
    async generateText(request) {
      // A deck is thousands of tokens of JSON. Groq's free tier caps output at 512 tokens and would cut it
      // off mid-slide, so long writing goes to providers without that cap first; Groq is only a last resort.
      for (const providerId of PRESENTATION_PROVIDER_ORDER) {
        try {
          const result = await aiCompletionService.generateText({
            task: "deep_business_reasoning",
            providerId,
            requestedProviderModel: process.env.PRESENTATION_GENERATION_MODEL || undefined,
            system: request.system,
            prompt: request.prompt,
            userId: ctx.userId,
            projectId: ctx.projectId ?? null,
            chatId: ctx.chatId ?? null,
            maxOutputTokens: request.maxOutputTokens,
            temperature: request.temperature,
            timeoutMs: 75_000,
            // Slide JSON needs no reasoning pass; thinking first roughly doubled the wait.
            disableProviderReasoning: true,
            abortSignal: request.signal,
          });
          if (!result.aiUnavailable && result.text?.trim()) return result.text;
        } catch (error) {
          log.warn(`Presentation model call failed on ${providerId ?? "auto"}:`, error);
        }
      }
      throw new Error("The AI model is unavailable right now. Try again in a moment.");
    },
  };
}

const sourceSchema = z.object({
  name: z.string().max(120).describe("Where the text came from, e.g. the page title or file name."),
  text: z.string().max(60_000).describe("The source text itself. Only text the user or a tool actually returned."),
});

// Small models send numbers as text, an outline as plain strings, or one value where a list is expected. The
// schema accepts those shapes (still plain JSON schema for the provider) and `normalizeInput` repairs them, so a
// sloppy call builds the deck instead of failing validation and ending the turn.
const outlineEntrySchema = z.union([
  z.string().max(300),
  z.object({
    title: z.string().max(200).optional(),
    purpose: z.string().max(300).optional(),
    keyPoints: z.union([z.array(z.string().max(300)), z.string().max(1200)]).optional(),
    sourceRefs: z.array(z.string().max(40)).optional(),
  }),
]);

const sourceInputSchema = z.union([z.array(sourceSchema).max(12), z.string().max(60_000)]);
const listOrOne = z.union([z.array(z.string().max(40)), z.string().max(40)]);

function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  return typeof value === "string" && value.trim() ? value.split(/[\n;]+/).map((item) => item.trim()).filter(Boolean) : [];
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  return allowed.find((item) => item === text);
}

export function normalizeInput(input: Record<string, unknown>) {
  const outline = (Array.isArray(input.outline) ? input.outline : []).flatMap((entry): OutlineSection[] => {
    if (typeof entry === "string") return entry.trim() ? [{ title: entry.trim().slice(0, 120), purpose: "", keyPoints: [], sourceRefs: [] }] : [];
    if (!entry || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const title = typeof record.title === "string" ? record.title.trim().slice(0, 120) : "";
    if (!title) return [];
    return [{
      title,
      purpose: typeof record.purpose === "string" ? record.purpose.slice(0, 200) : "",
      keyPoints: toList(record.keyPoints).slice(0, 6).map((point) => point.slice(0, 220)),
      sourceRefs: toList(record.sourceRefs).slice(0, 12),
    }];
  });
  const sources: PresentationSource[] = typeof input.sources === "string"
    ? (input.sources.trim() ? [{ name: "Source", text: input.sources }] : [])
    : Array.isArray(input.sources)
      ? input.sources.flatMap((source) => {
          const record = source as Record<string, unknown> | null;
          return record && typeof record.text === "string" && record.text.trim()
            ? [{ name: typeof record.name === "string" && record.name.trim() ? record.name : "Source", text: record.text }]
            : [];
        })
      : [];
  const slideCount = Number(input.slideCount);
  const topic = [input.topic, input.details, outline[0]?.title, "Presentation"].find((value) => typeof value === "string" && value.trim().length >= 3) as string;
  return {
    topic: topic.trim().slice(0, 200),
    details: typeof input.details === "string" ? input.details.slice(0, 20_000) : undefined,
    audience: typeof input.audience === "string" ? input.audience.slice(0, 120) : undefined,
    goal: oneOf(input.goal, PRESENTATION_GOALS),
    tone: typeof input.tone === "string" ? input.tone.slice(0, 60) : undefined,
    language: typeof input.language === "string" ? input.language.slice(0, 40) : undefined,
    slideCount: Number.isFinite(slideCount) && slideCount > 0 ? Math.min(20, Math.max(4, Math.round(slideCount))) : undefined,
    direction: oneOf(input.direction, PRESENTATION_DIRECTIONS),
    template: isTemplateId(String(input.template ?? "").trim().toLowerCase()) ? String(input.template).trim().toLowerCase() : undefined,
    stage: oneOf(input.stage, ["outline", "deck"] as const),
    outline,
    sources,
    formats: toList(input.formats),
  };
}

/**
 * A progress beat shown while the model writes. It carries the slides finished so far (null = still being
 * written) so the deck panel can fill in live; the last thing a tool yields is the real result.
 */
export type PresentationProgress = {
  ok: true;
  stage: "working";
  message: string;
  title?: string;
  done?: number;
  total?: number;
  direction?: PresentationDirection;
  motion?: Motion;
  templateName?: string;
  slides?: Array<Slide | null>;
};

const HEARTBEAT_MS = 2_500;

/** Hands the latest build progress from the generator to the stream, waking it as soon as something changes. */
export class ProgressChannel {
  latest: (DeckProgress & { direction?: PresentationDirection; motion?: Motion; templateName?: string }) | null = null;
  private wake: (() => void) | null = null;
  push(progress: DeckProgress, meta: { direction?: PresentationDirection; motion?: Motion; templateName?: string } = {}) {
    this.latest = { ...progress, ...meta };
    this.wake?.();
  }
  wait(ms: number) {
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.wake = null;
        resolve();
      }, ms);
      this.wake = () => {
        clearTimeout(timer);
        this.wake = null;
        resolve();
      };
    });
  }
}

/**
 * Writing a deck takes the model well over the chat stream's 8 second no-output limit, which aborts the reply
 * ("Chunk timeout of 8000ms exceeded"). Each yield here is a preliminary result that resets that timer; the
 * final yield is the outcome. Same approach as the Windows computer tool.
 */
export async function* withHeartbeat(
  work: Promise<PresentationResult>,
  message: string,
  intervalMs = HEARTBEAT_MS,
  channel?: ProgressChannel
): AsyncGenerator<PresentationProgress | PresentationResult, void> {
  let settled = false;
  const safe = work.catch((error: unknown): PresentationResult => ({
    ok: false,
    errorCode: "presentation_error",
    message: error instanceof Error ? error.message : "The presentation could not be created.",
  }));
  void safe.then(() => {
    settled = true;
  });
  while (!settled) {
    const live = channel?.latest;
    yield {
      ok: true,
      stage: "working",
      message: live?.stage ?? message,
      ...(live ? { title: live.title, done: live.done, total: live.total, direction: live.direction, motion: live.motion, templateName: live.templateName, slides: live.slides } : {}),
    };
    await Promise.race([safe, channel ? channel.wait(intervalMs) : new Promise((resolve) => setTimeout(resolve, intervalMs))]);
    // Several slides can land together; batch them into one update.
    if (channel && !settled) await new Promise((resolve) => setTimeout(resolve, 200));
  }
  const result = await safe;
  if (!result.ok) log.warn(`Presentation step failed (${result.errorCode}): ${result.message}`);
  yield result;
}

/** Chat answers can be read by the model, so files (base64) and bulky fields stay out of its context. */
function forModel(output: PresentationResult | PresentationProgress) {
  if (output.ok && output.stage === "working") return { type: "json" as const, value: { ok: true, stage: "working" } };
  if (!output.ok) return { type: "json" as const, value: { ok: false, message: output.message } };
  if (output.stage === "outline") {
    return { type: "json" as const, value: { ok: true, stage: "outline", title: output.title, outline: output.outline, template: output.template.id, assumptions: output.assumptions, next: "Show the outline, let the user change it, then call generatePresentation with stage 'deck', the approved outline and the same template." } };
  }
  return {
    type: "json" as const,
    value: {
      ok: true,
      stage: "deck",
      title: output.title,
      template: output.template.id,
      deck: output.deck,
      flaggedSlides: output.flaggedSlides.map((index) => index + 1),
      assumptions: output.assumptions,
      files: output.files.map((file) => ({ format: file.format, fileName: file.fileName })),
      message: output.message,
    },
  };
}

export function generatePresentation(ctx: ToolContext) {
  const autonomous = Boolean(ctx.missionId || ctx.coworkerId);
  return tool({
    description:
      "Create a presentation (slide deck) as downloadable PowerPoint, web page or Markdown, with speaker notes. Use this whenever the user asks for a presentation, slides, a deck, a pitch deck, a PPT or PowerPoint, instead of generateDocument. In chat, first call it with stage 'outline' and show the sections so the user can reorder, rename, add or remove them, then call it again with stage 'deck' and the approved outline; skip the outline only when the user says to just build it. Pass any research, files or tool results as `sources`: claims are tied to them and anything unsupported is flagged for review. Never invent facts or figures.",
    inputSchema: z.object({
      topic: z.string().max(200).describe("What the presentation is about."),
      details: z.string().max(20_000).optional().describe("Everything else the user said: key messages, constraints, what the audience knows."),
      audience: z.string().max(120).optional(),
      goal: z.string().max(20).optional().describe("inform, persuade, report, teach or decide."),
      tone: z.string().max(60).optional(),
      language: z.string().max(40).optional().describe("Language to write the slides in."),
      slideCount: z.union([z.number(), z.string().max(4)]).optional().describe("Total slides including title and closing. Default 8."),
      direction: z.string().max(20).optional().describe("Visual style: rearvy (default), midnight or paper. Usually leave it out; the template sets it."),
      template: z.string().max(20).optional().describe(`Deck template. Omit to let Rearvy choose from the topic, audience and goal. Options: ${templateCatalog()}. Pass the same template back when building the deck after an outline.`),
      sources: sourceInputSchema.optional().describe("Research, files or tool results to ground the slides: a list of { name, text }, or one block of text."),
      stage: z.string().max(10).optional().describe("'outline' to plan sections only; 'deck' to build slides. Default 'deck'."),
      outline: z.array(outlineEntrySchema).max(30).optional().describe("The outline the user approved, when building the deck. Section titles as strings are fine."),
      formats: listOrOne.optional().describe("pptx (default), html, markdown."),
    }),
    execute: async function* (raw) {
      const input = normalizeInput(raw as Record<string, unknown>);
      const brief: PresentationBrief = {
        topic: input.topic,
        details: input.details,
        audience: input.audience,
        goal: input.goal,
        tone: input.tone,
        language: input.language,
        slideCount: input.slideCount,
        direction: input.direction,
        template: input.template,
      };
      const template = chooseTemplate(brief);
      const model = presentationModelFor(ctx);
      // Workers and automations run unattended, so they never stop at an outline.
      const stage = autonomous ? "deck" : input.stage ?? "deck";
      const channel = new ProgressChannel();
      const work =
        stage === "outline"
          ? runOutline(model, brief, input.sources)
          : runDeck(model, brief, {
              outline: input.outline.length ? input.outline : undefined,
              sources: input.sources,
              formats: input.formats,
              onProgress: (progress) => channel.push(progress, { direction: brief.direction ?? template.direction, motion: template.motion, templateName: template.name }),
            });
      yield* withHeartbeat(work, stage === "outline" ? "Planning the outline…" : "Writing the slides…", HEARTBEAT_MS, channel);
    },
    toModelOutput: ({ output }) => forModel(output),
  });
}

export function revisePresentation(ctx: ToolContext) {
  return tool({
    description:
      "Change a presentation made earlier in this conversation: tighten or rewrite one slide, or restyle the whole deck. Pass the deck exactly as generatePresentation returned it. Claims stay tied to the sources; changed slides are flagged if they cannot be rechecked. Use slideNumber (1-based) for one slide, omit it for the whole deck.",
    inputSchema: z.object({
      deck: z.object({ title: z.string().max(200).optional(), slides: z.array(z.record(z.string(), z.unknown())).max(40) }).describe("The deck as returned by generatePresentation."),
      instruction: z.string().max(600).describe("What to change, in the user's words."),
      slideNumber: z.union([z.number(), z.string().max(4)]).optional(),
      sources: sourceInputSchema.optional().describe("The same sources used originally, so changes can be rechecked."),
      topic: z.string().max(200).optional(),
      direction: z.string().max(20).optional(),
      template: z.string().max(20).optional().describe("The template the deck was built with, as generatePresentation returned it."),
      formats: listOrOne.optional(),
    }),
    execute: async function* (raw) {
      const deck = coerceDeck(raw.deck, (raw.topic ?? "").trim() || "Presentation");
      if (!deck) {
        yield { ok: false, errorCode: "invalid_request", message: "That deck could not be read. Pass the deck exactly as generatePresentation returned it." } satisfies PresentationResult;
        return;
      }
      const normalized = normalizeInput({ topic: raw.topic || deck.title, sources: raw.sources, formats: raw.formats, direction: raw.direction, template: raw.template });
      const slideNumber = Number(raw.slideNumber);
      const work = runRevise(presentationModelFor(ctx), {
        deck,
        instruction: raw.instruction.trim() || "Improve the slides.",
        slideIndex: Number.isInteger(slideNumber) && slideNumber >= 1 ? slideNumber - 1 : undefined,
        brief: { topic: normalized.topic },
        sources: normalized.sources,
        direction: normalized.direction,
        template: normalized.template,
        formats: normalized.formats,
      });
      yield* withHeartbeat(work, "Revising the slides…");
    },
    toModelOutput: ({ output }) => forModel(output),
  });
}
