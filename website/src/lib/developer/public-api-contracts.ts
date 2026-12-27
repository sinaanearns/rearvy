import { z } from "zod";

const MAX_MESSAGES = 100;
const MAX_MESSAGE_TEXT_CHARACTERS = 50_000;
const MAX_IMAGE_DATA_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES_PER_REQUEST = 4;
const MAX_OUTPUT_TOKENS = 8192;
const MAX_EMBEDDING_INPUTS = 32;
const MAX_EMBEDDING_INPUT_CHARACTERS = 20_000;
const MAX_EMBEDDING_TOTAL_CHARACTERS = 100_000;
const MAX_KNOWLEDGE_TEXT_CHARACTERS = 250_000;
const MAX_TOOL_ARGUMENT_BYTES = 64 * 1024;
const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/;

type PublicApiValidationCode =
  | "invalid_request"
  | "invalid_image_url"
  | "invalid_provider_response";

export class PublicApiValidationError extends Error {
  readonly status = 422;

  constructor(
    readonly code: PublicApiValidationCode,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
    this.name = "PublicApiValidationError";
  }
}

function invalidRequest(message: string, details?: unknown): never {
  throw new PublicApiValidationError("invalid_request", message, details);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function firstIssueMessage(error: z.ZodError) {
  const issue = error.issues[0];
  const path = issue?.path.length ? `${issue.path.join(".")}: ` : "";
  return `${path}${issue?.message || "Invalid request."}`;
}

function parseSchema<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    invalidRequest(firstIssueMessage(result.error), result.error.flatten());
  }
  return result.data;
}

function boundedString(max: number) {
  return z.string().trim().min(1).max(max);
}

const identifierSchema = boundedString(200).regex(
  /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/,
  "Must be a valid identifier."
);

export type PublicChatMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | { type: "image"; image: string }
      >;
};

function normalizeImageUrl(value: unknown) {
  const raw =
    typeof value === "string"
      ? value
      : isRecord(value) && typeof value.url === "string"
        ? value.url
        : "";
  const url = raw.trim();

  if (url.startsWith("https://")) {
    if (url.length > 8_192) {
      throw new PublicApiValidationError(
        "invalid_image_url",
        "Remote image URLs cannot exceed 8,192 characters."
      );
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new PublicApiValidationError("invalid_image_url", "The image URL is invalid.");
    }
    const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const isLiteralAddress = hostname.includes(":") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
    const isPrivateName =
      hostname === "localhost" ||
      [".localhost", ".local", ".internal", ".home", ".lan"].some((suffix) =>
        hostname.endsWith(suffix)
      );
    if (parsed.username || parsed.password || isLiteralAddress || isPrivateName) {
      throw new PublicApiValidationError(
        "invalid_image_url",
        "Remote images must use a public HTTPS hostname without embedded credentials."
      );
    }
    return url;
  }

  const dataMatch = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i.exec(url);
  if (dataMatch) {
    const estimatedBytes = Math.floor((dataMatch[2].length * 3) / 4);
    if (estimatedBytes > MAX_IMAGE_DATA_BYTES) {
      throw new PublicApiValidationError(
        "invalid_image_url",
        "Inline images cannot exceed 10 MiB."
      );
    }
    return url;
  }

  throw new PublicApiValidationError(
    "invalid_image_url",
    "Images must use a public HTTPS URL or a base64 PNG, JPEG, WebP, or GIF data URL."
  );
}

function normalizeChatMessages(value: unknown) {
  if (!Array.isArray(value) || value.length === 0) {
    invalidRequest("`messages` must contain at least one message.");
  }
  if (value.length > MAX_MESSAGES) {
    invalidRequest(`\`messages\` cannot contain more than ${MAX_MESSAGES} messages.`);
  }

  let imageCount = 0;
  const messages: PublicChatMessage[] = value.map((candidate, messageIndex) => {
    if (!isRecord(candidate)) {
      invalidRequest(`messages.${messageIndex} must be an object.`);
    }
    const role = candidate.role;
    if (role !== "system" && role !== "user" && role !== "assistant") {
      invalidRequest(`messages.${messageIndex}.role is invalid.`);
    }

    if (typeof candidate.content === "string") {
      const content = candidate.content.trim();
      if (!content) invalidRequest(`messages.${messageIndex}.content cannot be empty.`);
      if (content.length > MAX_MESSAGE_TEXT_CHARACTERS) {
        invalidRequest(
          `messages.${messageIndex}.content cannot exceed ${MAX_MESSAGE_TEXT_CHARACTERS} characters.`
        );
      }
      return { role, content };
    }

    if (!Array.isArray(candidate.content) || candidate.content.length === 0) {
      invalidRequest(`messages.${messageIndex}.content must be text or a non-empty parts array.`);
    }

    const parts = candidate.content.map((part, partIndex) => {
      if (!isRecord(part)) {
        invalidRequest(`messages.${messageIndex}.content.${partIndex} must be an object.`);
      }
      if (part.type === "text") {
        const text = typeof part.text === "string" ? part.text.trim() : "";
        if (!text) {
          invalidRequest(`messages.${messageIndex}.content.${partIndex}.text cannot be empty.`);
        }
        if (text.length > MAX_MESSAGE_TEXT_CHARACTERS) {
          invalidRequest(
            `messages.${messageIndex}.content.${partIndex}.text is too long.`
          );
        }
        return { type: "text" as const, text };
      }
      if (part.type === "image_url") {
        if (role !== "user") {
          invalidRequest("Only user messages may contain image input.");
        }
        imageCount += 1;
        return {
          type: "image" as const,
          image: normalizeImageUrl(part.image_url),
        };
      }
      invalidRequest(
        `messages.${messageIndex}.content.${partIndex}.type must be \"text\" or \"image_url\".`
      );
    });

    return { role, content: parts };
  });

  if (imageCount > MAX_IMAGES_PER_REQUEST) {
    invalidRequest(`A request can contain at most ${MAX_IMAGES_PER_REQUEST} images.`);
  }

  return { messages, imageCount };
}

const rearvyOptionsSchema = z
  .object({
    tools: z
      .object({
        enabled: z.boolean().optional().default(false),
        allowed: z.array(z.string().trim().regex(TOOL_NAME_PATTERN)).max(32).nullable().optional(),
      })
      .strict()
      .optional(),
    knowledge: z
      .object({
        enabled: z.boolean().optional().default(false),
        project_id: identifierSchema.nullable().optional(),
        limit: z.number().int().min(1).optional(),
        audience: z.enum(["team", "public"]).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .optional();

export type ParsedChatCompletionRequest = ReturnType<typeof parseChatCompletionRequest>;

export function parseChatCompletionRequest(value: unknown) {
  if (!isRecord(value)) invalidRequest("Request body must be a JSON object.");
  const normalized = normalizeChatMessages(value.messages);
  const rearvy = parseSchema(rearvyOptionsSchema, value.rearvy);
  const temperature =
    typeof value.temperature === "number" && Number.isFinite(value.temperature)
      ? Math.min(Math.max(value.temperature, 0), 2)
      : undefined;
  const maxOutputTokens =
    typeof value.max_tokens === "number" && Number.isFinite(value.max_tokens)
      ? Math.min(Math.max(Math.floor(value.max_tokens), 1), MAX_OUTPUT_TOKENS)
      : MAX_OUTPUT_TOKENS;
  const allowedTools = rearvy?.tools?.allowed
    ? Array.from(new Set(rearvy.tools.allowed))
    : null;

  return {
    model: typeof value.model === "string" && value.model.trim() ? value.model.trim() : undefined,
    messages: normalized.messages,
    hasImageInput: normalized.imageCount > 0,
    temperature,
    maxOutputTokens,
    stream: value.stream === true,
    rearvy: {
      tools: {
        enabled: rearvy?.tools?.enabled === true,
        allowed: allowedTools,
      },
      knowledge: {
        enabled: rearvy?.knowledge?.enabled === true,
        projectId: rearvy?.knowledge?.project_id ?? null,
        limit: Math.min(rearvy?.knowledge?.limit ?? 5, 5),
        audience: rearvy?.knowledge?.audience ?? null,
      },
    },
  };
}

const embeddingRequestSchema = z
  .object({
    input: z.union([
      boundedString(MAX_EMBEDDING_INPUT_CHARACTERS),
      z.array(boundedString(MAX_EMBEDDING_INPUT_CHARACTERS)).min(1).max(MAX_EMBEDDING_INPUTS),
    ]),
    model: z.string().trim().max(120).optional(),
    input_type: z.enum(["query", "passage"]).optional().default("query"),
    encoding_format: z.literal("float").optional().default("float"),
  })
  .strict();

export function parseEmbeddingRequest(value: unknown) {
  const parsed = parseSchema(embeddingRequestSchema, value);
  const inputs = Array.isArray(parsed.input) ? parsed.input : [parsed.input];
  if (inputs.reduce((total, input) => total + input.length, 0) > MAX_EMBEDDING_TOTAL_CHARACTERS) {
    invalidRequest(
      `Embedding input cannot exceed ${MAX_EMBEDDING_TOTAL_CHARACTERS} total characters.`
    );
  }
  return {
    inputs,
    inputType: parsed.input_type,
    model: parsed.model || "rearvy",
    encodingFormat: parsed.encoding_format,
  };
}

const knowledgeIngestSchema = z
  .object({
    title: boundedString(200),
    text: boundedString(MAX_KNOWLEDGE_TEXT_CHARACTERS),
    project_id: identifierSchema.nullable().optional(),
    source_identifier: boundedString(1_000).optional(),
    mime_type: z.literal("text/plain").optional(),
  })
  .strict();

export function parseKnowledgeIngestRequest(value: unknown) {
  const parsed = parseSchema(knowledgeIngestSchema, value);
  return {
    title: parsed.title,
    text: parsed.text,
    projectId: parsed.project_id ?? null,
    sourceType: "text" as const,
    sourceIdentifier: parsed.source_identifier ?? "rearvy-api",
    mimeType: parsed.mime_type ?? "text/plain",
  };
}

const knowledgeSearchSchema = z
  .object({
    query: boundedString(20_000),
    project_id: identifierSchema.nullable().optional(),
    limit: z.number().int().min(1).optional(),
    audience: z.enum(["team", "public"]).optional(),
  })
  .strict();

export function parseKnowledgeSearchRequest(value: unknown) {
  const parsed = parseSchema(knowledgeSearchSchema, value);
  return {
    query: parsed.query,
    projectId: parsed.project_id ?? null,
    limit: Math.min(parsed.limit ?? 5, 5),
    audience: parsed.audience ?? null,
  };
}

const toolExecutionSchema = z
  .object({
    tool: z.string().trim().regex(TOOL_NAME_PATTERN),
    arguments: z.record(z.string(), z.unknown()).optional().default({}),
  })
  .strict();

export function parseToolExecutionRequest(value: unknown) {
  const parsed = parseSchema(toolExecutionSchema, value);
  if (Buffer.byteLength(JSON.stringify(parsed.arguments), "utf8") > MAX_TOOL_ARGUMENT_BYTES) {
    invalidRequest("Tool arguments cannot exceed 64 KiB.");
  }
  return { toolName: parsed.tool, arguments: parsed.arguments };
}

const automationCreateSchema = z
  .object({
    name: boundedString(140),
    description: z.string().trim().max(1_000).nullable().optional(),
    task: boundedString(8_000),
    schedule: boundedString(80),
    timezone: boundedString(80).optional().default("UTC"),
    project_id: identifierSchema.nullable().optional(),
    run_target: z.enum(["sync", "browser", "python"]).optional().default("sync"),
    is_enabled: z.boolean().optional().default(true),
    approval_required: z.boolean().optional(),
    auto_execute_enabled: z.boolean().optional(),
    trusted_scope: z.enum(["none", "read_only", "trusted"]).optional(),
  })
  .strict();

export function normalizeAutomationCreateInput(value: unknown) {
  const parsed = parseSchema(automationCreateSchema, value);
  return {
    name: parsed.name,
    description: parsed.description ?? null,
    task: parsed.task,
    schedule: parsed.schedule,
    timezone: parsed.timezone,
    projectId: parsed.project_id ?? null,
    runTarget: parsed.run_target,
    isEnabled: parsed.is_enabled,
    // API-key possession alone is not proof that a human approved a future side effect.
    approvalRequired: true,
    autoExecuteEnabled: false,
    trustedScope: "none" as const,
  };
}

const automationPatchSchema = z
  .object({
    name: boundedString(140).optional(),
    description: z.string().trim().max(1_000).nullable().optional(),
    task: boundedString(8_000).optional(),
    schedule: boundedString(80).optional(),
    timezone: boundedString(80).optional(),
    project_id: identifierSchema.nullable().optional(),
    run_target: z.enum(["sync", "browser", "python"]).optional(),
    is_enabled: z.boolean().optional(),
    approval_required: z.boolean().optional(),
    auto_execute_enabled: z.boolean().optional(),
    trusted_scope: z.enum(["none", "read_only", "trusted"]).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "At least one field is required.");

export function normalizeAutomationPatchInput(value: unknown) {
  const parsed = parseSchema(automationPatchSchema, value);
  return {
    ...(parsed.name !== undefined ? { name: parsed.name } : {}),
    ...(parsed.description !== undefined ? { description: parsed.description } : {}),
    ...(parsed.task !== undefined ? { task: parsed.task } : {}),
    ...(parsed.schedule !== undefined ? { schedule: parsed.schedule } : {}),
    ...(parsed.timezone !== undefined ? { timezone: parsed.timezone } : {}),
    ...(parsed.project_id !== undefined ? { projectId: parsed.project_id } : {}),
    ...(parsed.run_target !== undefined ? { runTarget: parsed.run_target } : {}),
    ...(parsed.is_enabled !== undefined ? { isEnabled: parsed.is_enabled } : {}),
    approvalRequired: true,
    autoExecuteEnabled: false,
    trustedScope: "none" as const,
  };
}

const sizeToAspectRatio = {
  "1024x1024": "1:1",
  "1792x1024": "16:9",
  "1024x1792": "9:16",
  "1280x1024": "5:4",
  "1024x1280": "4:5",
  "1536x1024": "3:2",
  "1024x1536": "2:3",
} as const;

const imageGenerationSchema = z
  .object({
    prompt: boundedString(10_000),
    negative_prompt: z.string().trim().max(10_000).optional(),
    model: z.string().trim().max(120).optional(),
    size: z.enum(Object.keys(sizeToAspectRatio) as [keyof typeof sizeToAspectRatio, ...(keyof typeof sizeToAspectRatio)[]]).optional().default("1024x1024"),
    n: z.literal(1).optional().default(1),
    response_format: z.enum(["b64_json"]).optional().default("b64_json"),
    seed: z.number().int().min(0).optional().default(0),
    steps: z.number().int().min(5).max(100).optional().default(30),
    cfg_scale: z.number().min(0).max(9).optional().default(5),
  })
  .strict();

export function parseImageGenerationRequest(value: unknown) {
  const parsed = parseSchema(imageGenerationSchema, value);
  return {
    prompt: parsed.prompt,
    negativePrompt: parsed.negative_prompt,
    publicModel: parsed.model || "rearvy",
    aspectRatio: sizeToAspectRatio[parsed.size],
    size: parsed.size,
    count: parsed.n,
    responseFormat: parsed.response_format,
    seed: parsed.seed,
    steps: parsed.steps,
    cfgScale: parsed.cfg_scale,
  };
}

const base64PayloadSchema = z.string().min(1).max(30_000_000).regex(/^[A-Za-z0-9+/=]+$/);
const nvidiaImageResponseSchema = z.union([
  z.object({
    artifacts: z
      .array(
        z.object({
          base64: base64PayloadSchema,
          seed: z.number().int().optional(),
          finishReason: z.string().optional(),
        }).passthrough()
      )
      .min(1),
  }).passthrough(),
  z.object({
    data: z
      .array(
        z.object({
          b64_json: base64PayloadSchema,
          seed: z.number().int().optional(),
        }).passthrough()
      )
      .min(1),
  }).passthrough(),
]);

export function parseNvidiaImageResponse(value: unknown) {
  const result = nvidiaImageResponseSchema.safeParse(value);
  if (!result.success) {
    throw new PublicApiValidationError(
      "invalid_provider_response",
      "The image provider returned an invalid response."
    );
  }
  const payload = result.data as
    | { artifacts: Array<{ base64: string; seed?: number }> }
    | { data: Array<{ b64_json: string; seed?: number }> };
  if ("artifacts" in payload) {
    return payload.artifacts.map((artifact) => ({
      b64Json: artifact.base64,
      seed: artifact.seed ?? null,
    }));
  }
  return payload.data.map((image) => ({
    b64Json: image.b64_json,
    seed: image.seed ?? null,
  }));
}
