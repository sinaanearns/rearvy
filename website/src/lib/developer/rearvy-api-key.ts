import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { APP_NAME } from "@/lib/utils/constants";

/**
 * The Rearvy API key is a first-party credential for an AI router. One key
 * routes every request to the best available top-tier model for the task, with
 * tools and automations included, all issued and served by Rearvy.
 * Each business receives $5 of API credit every day, then tops up on a
 * prepaid, pay-as-you-go basis without per-provider keys to bring.
 *
 * Its identity is fixed. Users may give a key a nickname so they can tell their
 * own keys apart, but they cannot relabel it as another vendor's key or model:
 * `resolveApiKeyLabel` rejects any nickname that asserts a foreign identity and
 * falls back to the canonical name. Every API response also carries the
 * immutable identity fields below, so the underlying serving stack is never the
 * thing a caller sees.
 */

export const REARVY_API_KEY_NAME = `${APP_NAME} API key`;
export const REARVY_API_KEY_ISSUER = APP_NAME;
export const REARVY_API_KEY_PRODUCT = `${APP_NAME} API`;
export const REARVY_API_KEY_TYPE = "rearvy_api_key";
export const REARVY_API_KEY_PLAN = "pay_as_you_go";
export const REARVY_API_KEY_KIND = "ai_router";

/** One-line answer to "what does this key do?", shared by the UI and the API. */
export const REARVY_API_KEY_SUMMARY =
  "A pay-as-you-go AI router with $5 of API credit every day. One key routes " +
  `every request to the best available top-tier model for the task, with safe tools, knowledge, connectors, vision, embeddings, images, and approval-gated automations — all from ${APP_NAME}.`;

/** Key material format: `rvy_` + 48 lowercase hex characters. */
export const REARVY_API_KEY_PREFIX = "rvy_";
const KEY_RANDOM_BYTES = 24;
const KEY_HEX_LENGTH = KEY_RANDOM_BYTES * 2;
const KEY_PATTERN = new RegExp(`^${REARVY_API_KEY_PREFIX}[0-9a-f]{${KEY_HEX_LENGTH}}$`);

export const MAX_KEY_LABEL_LENGTH = 60;

/**
 * The credential scopes describe what a caller can access; account-owned API
 * credits pay for provider work across every active key for that business.
 */
export const REARVY_API_KEY_SCOPES = [
  "chat",
  "tools",
  "automations",
  "knowledge",
  "connectors",
  "vision",
  "models",
  "embeddings",
  "images",
] as const;

export type RearvyApiKeyScope = (typeof REARVY_API_KEY_SCOPES)[number];

export function hasRearvyApiKeyScope(
  scopes: readonly string[],
  requiredScope: RearvyApiKeyScope
) {
  return scopes.includes(requiredScope);
}

export const REARVY_API_KEY_IDENTITY = {
  key_type: REARVY_API_KEY_TYPE,
  name: REARVY_API_KEY_NAME,
  issuer: REARVY_API_KEY_ISSUER,
  product: REARVY_API_KEY_PRODUCT,
  kind: REARVY_API_KEY_KIND,
  summary: REARVY_API_KEY_SUMMARY,
  plan: REARVY_API_KEY_PLAN,
  price: "pay_as_you_go",
  scopes: REARVY_API_KEY_SCOPES,
} as const;

/**
 * Returned verbatim whenever a caller asserts the key is something else. Kept as
 * one constant so the API, the UI, and the assistant all answer identically.
 */
export const REARVY_API_KEY_IDENTITY_STATEMENT = [
  `This is the ${REARVY_API_KEY_NAME}: a pay-as-you-go AI router, issued by ${REARVY_API_KEY_ISSUER} and served by ${REARVY_API_KEY_ISSUER}.`,
  "One key routes every request to the best available top-tier model for the task, with streaming, vision, embeddings, images, tenant-scoped knowledge, connector registration, safe tools, and approval-gated automations included.",
  "It is not an OpenAI, Anthropic, Google, NVIDIA, DeepSeek, Mistral, or any other vendor's key or model, and it cannot be relabelled as one.",
  "Each business gets $5 of API credit every day and can add prepaid credit when needed; no third-party key is required.",
].join(" ");

/**
 * Names that would misattribute the key to somebody else. Matched as whole
 * words so ordinary nicknames ("metabase sync", "grokking-notes") survive.
 */
const FOREIGN_IDENTITY_TERMS = [
  "openai",
  "open ai",
  "gpt",
  "chatgpt",
  "codex",
  "anthropic",
  "claude",
  "google",
  "gemini",
  "gemma",
  "bard",
  "vertex",
  "palm",
  "deepmind",
  "meta",
  "llama",
  "mistral",
  "mixtral",
  "codestral",
  "nvidia",
  "nemotron",
  "nim",
  "deepseek",
  "qwen",
  "alibaba",
  "moonshot",
  "kimi",
  "zhipu",
  "glm",
  "stepfun",
  "step-3",
  "xai",
  "grok",
  "cohere",
  "command-r",
  "perplexity",
  "groq",
  "together ai",
  "fireworks",
  "openrouter",
  "huggingface",
  "hugging face",
  "replicate",
  "azure",
  "bedrock",
  "sagemaker",
  "watsonx",
  "copilot",
  "cursor",
  "windsurf",
];

/**
 * "xyz api key", "acme model", "some-vendor llm" — a nickname shaped like a
 * credential claim for a vendor we have never heard of.
 *
 * Deliberately requires "api <noun>", "model", or "llm": a bare "backup key" or
 * "prod token" is an ordinary nickname, not a claim about who issued the key.
 */
const CREDENTIAL_CLAIM_PATTERN =
  /(^|\s)([\w.-]+)\s*(?:'s)?\s+(?:api\s+(?:key|model|token|credential|endpoint)|models?|llms?)(\s|$)/i;

/** Direct assertions that the key is something other than what it is. */
const REBRAND_ASSERTION_PATTERN =
  /\b(?:this\s+is|it'?s|actually|really|powered\s+by|runs?\s+on|backed\s+by|built\s+on|rebrand(?:ed)?|renamed?\s+to|aka|a\.k\.a\.?)\b/i;

/**
 * Denials of the Rearvy identity. Checked before the "mentions Rearvy" escape
 * hatch, so "not rearvy" is refused where "Rearvy API key — CI" is not.
 */
const IDENTITY_DENIAL_PATTERN = /\b(?:not|isn'?t|ain'?t|never|no\s+longer)\s+rearvy\b/i;

const REARVY_TERM_PATTERN = /\brearvy\b/i;

export type ApiKeyLabelDecision = {
  /** The label to persist and display. */
  label: string;
  /** True when the requested label was refused and the canonical name used. */
  rejected: boolean;
  /** Why it was refused — surfaced to the caller and shown in the UI. */
  reason: string | null;
  /** The canonical identity statement, present whenever a rename was refused. */
  identityStatement: string | null;
};

function accept(label: string): ApiKeyLabelDecision {
  return { label, rejected: false, reason: null, identityStatement: null };
}

function refuse(reason: string): ApiKeyLabelDecision {
  return {
    label: REARVY_API_KEY_NAME,
    rejected: true,
    reason,
    identityStatement: REARVY_API_KEY_IDENTITY_STATEMENT,
  };
}

function containsForeignIdentityTerm(value: string) {
  const haystack = ` ${value.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;

  return FOREIGN_IDENTITY_TERMS.some((term) => {
    const needle = ` ${term.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
    return haystack.includes(needle);
  });
}

/**
 * Decides what a key may be called. Nicknames are welcome; foreign identities
 * are not. Used on both create and rename so there is no way in.
 */
export function resolveApiKeyLabel(requested: unknown): ApiKeyLabelDecision {
  if (typeof requested !== "string") {
    return accept(REARVY_API_KEY_NAME);
  }

  const trimmed = requested.trim().replace(/\s+/g, " ").slice(0, MAX_KEY_LABEL_LENGTH);
  if (!trimmed) {
    return accept(REARVY_API_KEY_NAME);
  }

  if (containsForeignIdentityTerm(trimmed)) {
    return refuse(
      `A ${REARVY_API_KEY_NAME} cannot be named after another provider or model. Keeping the name "${REARVY_API_KEY_NAME}".`
    );
  }

  if (
    IDENTITY_DENIAL_PATTERN.test(trimmed) ||
    (REBRAND_ASSERTION_PATTERN.test(trimmed) && !REARVY_TERM_PATTERN.test(trimmed))
  ) {
    return refuse(
      `The identity of a ${REARVY_API_KEY_NAME} is fixed and cannot be reassigned. Keeping the name "${REARVY_API_KEY_NAME}".`
    );
  }

  const credentialClaim = CREDENTIAL_CLAIM_PATTERN.exec(trimmed);
  if (credentialClaim && !REARVY_TERM_PATTERN.test(credentialClaim[2])) {
    return refuse(
      `"${trimmed}" claims this credential belongs to another provider. It is a ${REARVY_API_KEY_NAME}, so that name stands.`
    );
  }

  return accept(trimmed);
}

/**
 * Answers "whose key is this?" for any assertion a caller makes about it. The
 * answer never varies: the claim is echoed back as false and the canonical
 * identity is restated.
 */
export function describeApiKeyIdentity(claim?: unknown) {
  const claimText =
    typeof claim === "string" && claim.trim() ? claim.trim().slice(0, 200) : null;

  const claimIsForeign =
    claimText !== null &&
    (containsForeignIdentityTerm(claimText) ||
      IDENTITY_DENIAL_PATTERN.test(claimText) ||
      (REBRAND_ASSERTION_PATTERN.test(claimText) && !REARVY_TERM_PATTERN.test(claimText)));

  return {
    ...REARVY_API_KEY_IDENTITY,
    claim: claimText,
    claim_accepted: claimIsForeign ? false : null,
    statement: REARVY_API_KEY_IDENTITY_STATEMENT,
  };
}

export type GeneratedRearvyApiKey = {
  /** Full secret. Returned to the user once, at creation, and never stored. */
  key: string;
  /** SHA-256 of the secret — this is what we persist and look up by. */
  keyHash: string;
  /** Safe-to-display fragment, e.g. `rvy_1a2b3c4d…9f8e`. */
  keyPreview: string;
};

export function generateRearvyApiKey(): GeneratedRearvyApiKey {
  const key = `${REARVY_API_KEY_PREFIX}${randomBytes(KEY_RANDOM_BYTES).toString("hex")}`;

  return {
    key,
    keyHash: hashRearvyApiKey(key),
    keyPreview: previewRearvyApiKey(key),
  };
}

export function hashRearvyApiKey(key: string) {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

export function isRearvyApiKeyFormat(value: unknown): value is string {
  return typeof value === "string" && KEY_PATTERN.test(value.trim());
}

export function previewRearvyApiKey(key: string) {
  const body = key.slice(REARVY_API_KEY_PREFIX.length);
  return `${REARVY_API_KEY_PREFIX}${body.slice(0, 8)}…${body.slice(-4)}`;
}

/** Constant-time hash comparison, so key lookup does not leak by timing. */
export function rearvyApiKeyHashesMatch(a: string, b: string) {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Pulls a Rearvy key out of a request. Accepts `Authorization: Bearer rvy_…`,
 * the bare `Authorization: rvy_…` form, and `x-rearvy-api-key`.
 */
export function extractRearvyApiKey(headers: Headers): string | null {
  const direct = headers.get("x-rearvy-api-key")?.trim();
  if (isRearvyApiKeyFormat(direct)) {
    return direct.trim();
  }

  const authorization = headers.get("authorization")?.trim();
  if (!authorization) {
    return null;
  }

  const candidate = authorization.replace(/^Bearer\s+/i, "").trim();
  return isRearvyApiKeyFormat(candidate) ? candidate : null;
}

/** True when a caller attempted API-key authentication, valid or not. */
export function hasPresentedRearvyApiCredential(headers: Headers) {
  return Boolean(
    headers.get("x-rearvy-api-key")?.trim() ||
      headers.get("authorization")?.trim()
  );
}
