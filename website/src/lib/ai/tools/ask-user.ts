import { tool } from "ai";
import { z } from "zod";
import type { ToolContext } from "../types";

const ASK_USER_KINDS = [
  "clarification",
  "approval",
  "verification",
  "decision",
  "sensitive",
] as const;

const ASK_USER_PURPOSES = [
  "signup_account_identifier",
  "clip_video_approval",
  "sign_in",
  "verification_code",
  "connect_google",
] as const;

const ASK_USER_ALTERNATE_PROVIDERS = ["google", "facebook", "apple", "github", "microsoft"] as const;


const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/g;

function normalizeText(value: unknown, maxLength: number) {
  if (typeof value !== "string") {
    return undefined;
  }

  const cleaned = value.replace(CONTROL_CHAR_PATTERN, " ").trim();
  if (!cleaned) {
    return undefined;
  }

  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function requiredTextSchema(fieldName: string, maxLength: number) {
  return z.string().transform((value, ctx) => {
    const cleaned = normalizeText(value, maxLength);
    if (!cleaned) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `${fieldName} is required.`,
      });
      return z.NEVER;
    }

    return cleaned;
  });
}

function optionalTextSchema(maxLength: number) {
  return z
    .string()
    .transform((value) => normalizeText(value, maxLength))
    .optional();
}

function normalizeTimestamp(value: unknown) {
  const cleaned = normalizeText(value, 80);
  if (!cleaned) {
    return undefined;
  }

  const timestamp = Date.parse(cleaned);
  if (!Number.isFinite(timestamp)) {
    return undefined;
  }

  return new Date(timestamp).toISOString();
}

const askUserChoiceSchema = z.object({
  id: requiredTextSchema("choice id", 80).describe(
    "Stable identifier returned as `choice` when the user picks this option."
  ),
  label: requiredTextSchema("choice label", 140).describe(
    "The answer in a few words, phrased the way the user would say it."
  ),
  description: optionalTextSchema(500).describe(
    "Optional one-line consequence of picking this option."
  ),
});

export const askUserInputSchema = z.object({
  kind: z
    .enum(ASK_USER_KINDS)
    .default("clarification")
    .describe(
      "Use approval before a consequential action, sensitive when the reply may contain private data, otherwise clarification or decision."
    ),
  purpose: z
    .enum(ASK_USER_PURPOSES)
    .optional()
    .describe(
      "Only set when a built-in flow's instructions name a purpose. sign_in shows a secure login card for `site` (the password goes to the encrypted vault, never to you; the reply is choice `saved` or `use_<provider>`). verification_code shows a one-time-code field for `site` (the reply `answer` is the code). connect_google shows a Sign in to Google button (the reply is choice `connected`)."
    ),
  site: optionalTextSchema(253).describe(
    "The website a sign_in or verification_code card is for, such as instagram.com."
  ),
  alternateProvider: z
    .enum(ASK_USER_ALTERNATE_PROVIDERS)
    .optional()
    .describe(
      "sign_in only: another account the site accepts, such as facebook for Instagram. Shown behind a Back button."
    ),
  title: optionalTextSchema(120).describe(
    'Short card header of two to five words. Defaults to "Question".'
  ),
  prompt: requiredTextSchema("prompt", 2000).describe(
    "The question itself: one or two sentences that include the context needed to answer, ending with a question mark."
  ),
  placeholder: optionalTextSchema(240).describe(
    "Hint text for the field where the user can type their own answer."
  ),
  context: optionalTextSchema(3000).describe(
    "Optional extra background shown under the question."
  ),
  choices: z
    .array(askUserChoiceSchema)
    .max(6)
    .optional()
    .describe(
      'Two to four short, mutually exclusive answers with the recommended one first. Omit only for free-form answers such as a URL, name, or code. Never add an "Other" option: the user can always type their own answer.'
    ),
  allowSkip: z
    .boolean()
    .default(true)
    .describe("Whether the user may skip the question."),
  sensitive: z
    .boolean()
    .default(false)
    .describe("True when the reply may contain private data."),
  requestedAction: optionalTextSchema(1000).describe(
    "The action that is waiting on this answer."
  ),
});

export const askUserAttachmentSchema = z.object({
  name: requiredTextSchema("attachment name", 255),
  contentType: requiredTextSchema("attachment content type", 120),
  size: z.number().finite().nonnegative(),
  kind: z.enum(["image", "file"]).default("file"),
});

export const askUserOutputSchema = z.object({
  status: z.enum(["answered", "skipped", "rejected"]),
  answer: optionalTextSchema(8000),
  choice: optionalTextSchema(120),
  attachments: z.array(askUserAttachmentSchema).max(5).optional(),
  respondedAt: z.unknown().optional(),
}).transform((output) => {
  const respondedAt = normalizeTimestamp(output.respondedAt);

  return {
    status: output.status,
    ...(output.answer !== undefined ? { answer: output.answer } : {}),
    ...(output.choice !== undefined ? { choice: output.choice } : {}),
    ...(output.attachments !== undefined ? { attachments: output.attachments } : {}),
    ...(respondedAt !== undefined ? { respondedAt } : {}),
  };
});

export type AskUserInput = z.infer<typeof askUserInputSchema>;
export type AskUserOutput = z.infer<typeof askUserOutputSchema>;

export function normalizeAskUserInput(input: unknown): AskUserInput {
  return askUserInputSchema.parse(input);
}

export function normalizeAskUserOutput(output: unknown): AskUserOutput {
  return askUserOutputSchema.parse(output);
}

export function askUserTool(ctx: ToolContext) {
  void ctx;

  return tool({
    description:
      "Ask the user a question and wait for the reply before continuing. Use this for every question you need answered, including missing details, a choice between approaches, an approval, or a verification code, instead of writing the question in your reply or guessing. The question appears as a card with numbered options; the user can pick one, type their own answer, or skip. The result has status answered, skipped, or rejected, plus `choice` (the picked option id) and `answer` (the option label or the user's own words). Ask one question per call.",
    inputSchema: askUserInputSchema,
  });
}
