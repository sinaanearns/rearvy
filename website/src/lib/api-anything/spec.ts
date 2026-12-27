import { z } from "zod";

/**
 * Website APIs ("web APIs") are operations API Anything learned from a site's
 * own frontend: a captured request template with slots for the caller's
 * inputs. The vendored package (third_party/api-anything) owns the full spec
 * format; Rearvy reads only the parts it lists, filters and routes on, and
 * keeps everything else verbatim so a spec round-trips unchanged.
 */

export const WEB_API_SITE_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const WEB_API_OP_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export class WebApiError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "WebApiError";
  }
}

/** Lower-cased site name, refused when it could name a path outside a site directory. */
export function normalizeWebApiSiteName(input: unknown): string {
  const name = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (!WEB_API_SITE_NAME.test(name) || name.includes("..")) {
    throw new WebApiError("A site name is lower-case letters, digits, dots, dashes or underscores, such as hacker-news.");
  }
  return name;
}

export function normalizeWebApiOperationName(input: unknown): string {
  const name = typeof input === "string" ? input.trim() : "";
  if (!WEB_API_OP_NAME.test(name)) {
    throw new WebApiError("An operation name is letters and digits, such as searchBooks.");
  }
  return name;
}

const webApiParamSchema = z
  .object({
    name: z.string(),
    type: z.string().optional(),
    required: z.boolean().optional(),
    example: z.unknown().optional(),
    description: z.string().optional(),
    hint: z.string().optional(),
    pattern: z.string().optional(),
  })
  .loose();

const webApiOperationSchema = z
  .object({
    name: z.string().regex(WEB_API_OP_NAME),
    description: z.string().optional(),
    params: z.array(webApiParamSchema).default([]),
    readOnly: z.boolean().default(true),
    minTier: z.number().int().min(1).max(3).optional(),
    learnedLoggedIn: z.boolean().optional(),
  })
  .loose();

export const webApiSiteSchema = z
  .object({
    name: z.string().regex(WEB_API_SITE_NAME),
    displayName: z.string().optional(),
    baseUrl: z.string().url(),
    description: z.string().optional(),
    operations: z.array(webApiOperationSchema),
  })
  .loose();

export type WebApiSite = z.infer<typeof webApiSiteSchema>;
export type WebApiOperation = z.infer<typeof webApiOperationSchema>;

export function parseWebApiSite(value: unknown): WebApiSite {
  const parsed = webApiSiteSchema.safeParse(value);
  if (!parsed.success) {
    throw new WebApiError(`The site spec is not valid: ${parsed.error.issues[0]?.message ?? "unknown error"}.`);
  }
  return parsed.data;
}

/** What API Anything's `call` answers, as the CLI and library print it. */
export const webApiCallResultSchema = z
  .object({
    ok: z.boolean(),
    class: z.string(),
    data: z.unknown().optional(),
    truncated: z.string().optional(),
    tier: z.number().int().optional(),
    healed: z.boolean().optional(),
    ms: z.number().optional(),
    reason: z.string().optional(),
    next: z.string().optional(),
  })
  .loose();

export type WebApiCallResult = z.infer<typeof webApiCallResultSchema>;

/** The cookie jar API Anything keeps per site (`sessions/<site>.json`). */
export const webApiSessionSchema = z
  .object({
    cookies: z.array(z.record(z.string(), z.unknown())).max(2_000),
    values: z.record(z.string(), z.string()).default({}),
    source: z.string().optional(),
    updatedAt: z.string().optional(),
  })
  .loose();

export type WebApiSession = z.infer<typeof webApiSessionSchema>;

/** Parses a session file's text, or null when it holds nothing usable. */
export function parseWebApiSession(text: string | null | undefined): WebApiSession | null {
  if (!text) return null;
  try {
    const parsed = webApiSessionSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Secret strings a session holds (cookie and session values of 8+ characters,
 * the same floor API Anything uses), so a spec can be checked for leaks.
 */
export function sessionSecrets(session: WebApiSession | null): string[] {
  if (!session) return [];
  const secrets = new Set<string>();
  for (const cookie of session.cookies) {
    const value = cookie.value;
    if (typeof value === "string" && value.length >= 8) secrets.add(value);
  }
  for (const value of Object.values(session.values)) {
    if (value.length >= 8) secrets.add(value);
  }
  return [...secrets];
}

/** True when a spec carries any of the session's secret values, raw or URL-encoded. */
export function specLeaksSession(specJson: string, session: WebApiSession | null): boolean {
  return sessionSecrets(session).some(
    (secret) => specJson.includes(secret) || specJson.includes(encodeURIComponent(secret))
  );
}
