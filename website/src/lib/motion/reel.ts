import { z } from "zod";

const line = z.string().trim().min(1).max(42);
import { storyboard, directedShot } from "./storyboard";
const legacyReel = z
  .object({
    brand: z.string().trim().max(28),
    treatment: z.enum(["illustrated", "opener"]).optional(),
    narration: z.string().max(1000),
    shots: z
      .array(
        z.object({
          view: z.enum([
            "inbox",
            "prompt",
            "checklist",
            "draft",
            "calendar",
            "finish",
          ]),
          title: line,
          rows: z.array(line).length(3),
        }),
      )
      .min(1)
      .max(10),
  })
  .superRefine(({ shots, treatment }, ctx) => {
    if (treatment === "opener") {
      if (shots.length !== 1 || shots[0]?.view !== "inbox")
        ctx.addIssue({ code: "custom", message: "Expected one opening shot" });
      return;
    }
    if (
      new Set(shots.map((s) => s.view)).size < 4 ||
      new Set(shots.map((s) => s.title.toLowerCase())).size !== shots.length ||
      shots.some(
        (s, i) =>
          (s.view === "finish") !== (i === shots.length - 1) ||
          s.view === shots[i - 1]?.view ||
          new Set(s.rows).size !== 3,
      )
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Expected distinct shots and a closing action",
      });
    }
  });
export const reelSchema = z.union([
  storyboard.extend({
    treatment: z.literal("directed"),
    shots: z
      .array(
        directedShot.safeExtend({
          view: z.enum([
            "inbox",
            "prompt",
            "checklist",
            "draft",
            "calendar",
            "finish",
          ]),
        }),
      )
      .min(1)
      .max(12),
  }),
  legacyReel,
]);
export type Reel = z.infer<typeof reelSchema> & {
  portrait?: HTMLCanvasElement;
};

export function reelLength(
  prompt: string,
  duration: number,
  hasReference: boolean,
) {
  if (
    hasReference ||
    duration < 12 ||
    /\b(?:logo (?:animation|reveal|loop)|single (?:shot|scene)|photorealistic|cinematic footage|no (?:ui|text)|without text)\b/i.test(
      prompt,
    )
  )
    return 0;
  return /\b(?:rearvy|crm|saas|productivity (?:app|software)|ai assistant)\b/i.test(
    prompt,
  ) &&
    /\b(?:video|promo|ad|advertisement|commercial|reels?|demo|explainer|launch|spot)\b/i.test(
      prompt,
    )
    ? Math.min(10, Math.max(4, Math.ceil(duration / 5)))
    : 0;
}

export function reelInstructions(count: number) {
  return `Direct a motion graphics product demo. Output JSON only: {"brand":"exact brand from brief or empty string","narration":"one natural voiceover following the shots in order","shots":[{"view":"inbox","title":"Three loose ends","rows":["Review the proposal","Check the calendar","Draft a reply"]}]}.
Write exactly ${count} different shots about ONE concrete task from the brief. Show the initial problem, the request, progress and the result. No unsupported metrics, promises or invented features. Never imply an email was sent without approval.
Use at least four distinct views, never repeat adjacent views. Choose from inbox (three outstanding requests), prompt (three lines of a single typed command), checklist (three actions), draft (three lines of a draft email), calendar (three agenda items), finish (three short takeaways). Use finish only and always last. Every shot has one distinct title of at most 5 words and exactly 3 different nonempty rows. Max 32 characters per title or row. Avoid generic slogans and repeated text. Honor requested language and wording. Stay under maximumSpokenWords for narration. No markdown.`;
}

// A curated, editable example for an otherwise unspecified Rearvy spot.
// Specific instructions and reference uploads always go to the director.
export function rearvySpot(
  prompt: string,
  duration: number,
  reference: boolean,
) {
  if (
    reference ||
    duration !== 30 ||
    !/\brearvy\b/i.test(prompt) ||
    !/\b(?:promo|commercial|ad|reel)\b/i.test(prompt) ||
    prompt
      .toLowerCase()
      .replace(
        /\b(?:motion|please|make|create|generate|a|an|the|for|about|rearvy|ai|promo|promotional|video|commercial|ad|reel|vertical|30|seconds?|s|30s)\b|[\s.,!\/-]/g,
        "",
      )
  )
    return;
  return reelSchema.parse({
    brand: "Rearvy",
    narration:
      "Your client call starts in ten minutes. Where’s that quote? Ask Rearvy to pull together the details for Maya’s call. There’s the revised quote, the delivery date, and the open question. Now you’ve got an agenda you can actually use. After the call, review the follow-up. You decide when to send it. From the first question to the next step. Rearvy.",
    shots: [
      {
        view: "inbox",
        title: "Ten minutes to go.",
        rows: [
          "Maya · Client call at 10",
          "Delivery date changed",
          "Where’s the latest quote?",
        ],
      },
      {
        view: "prompt",
        title: "Ask Rearvy.",
        rows: [
          "Prep me for Maya’s call.",
          "Find the revised quote",
          "and the delivery date.",
        ],
      },
      {
        view: "checklist",
        title: "The details, in one place.",
        rows: [
          "Quote · Revision 03",
          "Delivery · Friday",
          "Open · Who signs off?",
        ],
      },
      {
        view: "calendar",
        title: "Ready for Maya.",
        rows: [
          "Confirm the quote",
          "Agree on Friday delivery",
          "Name the approver",
        ],
      },
      {
        view: "draft",
        title: "Your call to send.",
        rows: [
          "Hi Maya,",
          "Friday works for delivery.",
          "Can you confirm who signs off?",
        ],
      },
      {
        view: "finish",
        title: "Try Rearvy.",
        rows: ["Prep the call.", "Get the details.", "Review the reply."],
      },
    ],
  });
}

// Local, editable product film. The optional portrait is a separate job input.
export function threeMovesSpot(duration = 21): Reel {
  const film = reelSchema.parse({
    treatment: "illustrated",
    brand: "Rearvy",
    narration:
      "Think three moves ahead. Ten minutes until Maya’s call. Ask Rearvy to find the latest quote and check the delivery date. Walk into the meeting with your brief ready.",
    shots: [
      {
        view: "inbox",
        title: "Think three moves ahead.",
        rows: ["Think three", "moves ahead.", "Puzzle"],
      },
      {
        view: "calendar",
        title: "Maya’s call in",
        rows: ["10:00", "Maya", "Countdown"],
      },
      {
        view: "prompt",
        title: "“Rearvy, prep me for Maya’s call.”",
        rows: [
          "Find the latest quote",
          "Check the delivery date",
          "Ask Rearvy",
        ],
      },
      {
        view: "checklist",
        title: "Friday delivery",
        rows: ["Friday", "Delivery", "Confirmed"],
      },
      {
        view: "finish",
        title: "Rearvy",
        rows: ["BRIEF READY", "OPEN BRIEF", "Review"],
      },
    ],
  });
  if (duration !== 4) return film;
  return reelSchema.parse({
    ...film,
    treatment: "opener",
    shots: film.shots.slice(0, 1),
    narration: film.shots[0].title,
  });
}
