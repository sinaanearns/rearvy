import { isPlainObject, truncate } from "../json";
import type { NodeContext, NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem } from "../types";
import { PRESENTATION_FORMATS } from "@/lib/presentations/types";
import { runDeck } from "@/lib/presentations/service";
import type { PresentationModel } from "@/lib/presentations/generate";
import {
  PRESENTATION_DIRECTIONS,
  PRESENTATION_GOALS,
  type PresentationDirection,
  type PresentationGoal,
  type PresentationSource,
} from "@/lib/presentations/types";
import { cloneJson, derive, setPath, toText } from "./helpers";

/**
 * An automation step that builds a slide deck from the data it is given. It
 * only reads its inputs and produces a deck as data (and optionally a file);
 * it sends and publishes nothing, so it carries no side-effect risk.
 */

const MAX_SOURCES = 12;

/** Accepts text, a list of text, or a list of { name, text } and returns citable sources. */
export function sourcesFromValue(value: unknown): PresentationSource[] {
  if (value === undefined || value === null || value === "") return [];
  const list = Array.isArray(value) ? value : [value];
  const out: PresentationSource[] = [];
  list.slice(0, MAX_SOURCES).forEach((entry, index) => {
    if (isPlainObject(entry) && typeof entry.text === "string") {
      out.push({ name: typeof entry.name === "string" && entry.name.trim() ? entry.name : `Source ${index + 1}`, text: entry.text });
    } else {
      const text = typeof entry === "string" ? entry : toText(entry);
      if (text.trim()) out.push({ name: `Source ${index + 1}`, text });
    }
  });
  return out;
}

function modelFor(ctx: NodeContext): PresentationModel {
  return {
    async generateText(request) {
      ctx.charge("aiCalls");
      try {
        const result = await ctx.services.ai.generateText({
          system: request.system,
          prompt: request.prompt,
          maxOutputTokens: request.maxOutputTokens,
          temperature: request.temperature,
          signal: ctx.signal,
        });
        if (!result.text.trim()) throw new Error("The model returned no text.");
        return result.text;
      } catch (error) {
        if (error instanceof FlowError) throw error;
        throw new FlowError("ai", `The AI step failed: ${error instanceof Error ? truncate(error.message, 200) : "unknown error"}`, { retryable: true });
      }
    },
  };
}

export const presentationNode: NodeTypeDef = {
  type: "ai.presentation",
  label: "AI: build presentation",
  category: "ai",
  description:
    "Builds a slide deck from a topic and the data you give it (research, a report, a CRM record). Claims are tied to the 'sources' you pass; slides it cannot support are flagged for review instead of filled with guesses. Adds the deck to each item as 'outputField' (title, slides with speaker notes, flagged slide numbers). Optionally attaches a PowerPoint file as base64. Sends and publishes nothing. Counts toward the run's AI-call limit.",
  params: [
    p.str("topic", "What the presentation is about. Can use {{ expressions }}.", { required: true, max: 200 }),
    p.str("details", "Key messages and constraints, in plain words.", { max: 4000 }),
    p.json("sources", "The evidence to ground the deck in: text, or a list of { name, text }. Example: {{ $json.reportText }}. With none, every content slide is flagged for review."),
    p.str("audience", "Who it is for.", { max: 120 }),
    p.oneOf("goal", PRESENTATION_GOALS, "What the deck should do.", { default: "inform" }),
    p.num("slideCount", "Total slides including title and closing.", { min: 4, max: 20, default: 8 }),
    p.oneOf("direction", PRESENTATION_DIRECTIONS, "Visual style.", { default: "rearvy" }),
    p.oneOf("attach", ["none", ...PRESENTATION_FORMATS], "Attach a file to the output: pptx, html or markdown. Files can be large; leave as none unless a later step uses it.", { default: "none" }),
    p.str("outputField", "Field that receives the result.", { default: "presentation" }),
    p.bool("mergeInput", "Keep the input item's fields.", { default: true }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  async execute(ctx) {
    const items = ctx.items.length ? ctx.items : [{ json: {} } as FlowItem];
    if (items.length > 3) {
      throw new FlowError("limit", `Building presentations handles at most 3 items per run, but ${items.length} arrived. Add a Limit step first.`);
    }
    const out: FlowItem[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const params = ctx.params(i);
      const attach = String(params.attach ?? "none");
      const result = await runDeck(
        modelFor(ctx),
        {
          topic: String(params.topic),
          details: typeof params.details === "string" ? params.details : undefined,
          audience: typeof params.audience === "string" && params.audience ? params.audience : undefined,
          goal: (PRESENTATION_GOALS as readonly string[]).includes(String(params.goal)) ? (params.goal as PresentationGoal) : "inform",
          slideCount: typeof params.slideCount === "number" ? params.slideCount : undefined,
          direction: (PRESENTATION_DIRECTIONS as readonly string[]).includes(String(params.direction)) ? (params.direction as PresentationDirection) : "rearvy",
        },
        { sources: sourcesFromValue(params.sources), formats: attach === "none" ? ["markdown"] : [attach], signal: ctx.signal }
      );
      if (!result.ok || result.stage !== "deck") {
        throw new FlowError("ai", `The presentation step failed: ${truncate(result.ok ? "No deck was produced." : result.message, 200)}`, { retryable: result.ok ? false : result.errorCode === "model_failed" });
      }
      const file = attach === "none" ? null : result.files[0];
      const value = {
        title: result.title,
        slideCount: result.deck.slides.length,
        slides: result.deck.slides.map((slide, index) => ({ number: index + 1, layout: slide.layout, title: slide.title, bullets: slide.bullets, notes: slide.notes, needsReview: slide.review.flag, reviewReason: slide.review.reason })),
        flaggedSlides: result.flaggedSlides.map((index) => index + 1),
        assumptions: result.assumptions,
        message: result.message,
        ...(file ? { file: { fileName: file.fileName, mimeType: file.mimeType, sizeBytes: file.sizeBytes, base64: file.base64 } } : {}),
      };
      const json = params.mergeInput === false ? {} : cloneJson(items[i].json);
      setPath(json, String(params.outputField || "presentation"), value);
      out.push(derive(items[i], json));
    }
    return { outputs: { main: out } };
  },
  examples: [
    {
      title: "Weekly deck from a report",
      parameters: { topic: "Weekly sales review", sources: "{{ $json.reportText }}", audience: "Leadership team", goal: "report", slideCount: 8 },
    },
  ],
};

export const PRESENTATION_NODES: NodeTypeDef[] = [presentationNode];
