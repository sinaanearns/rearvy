/**
 * Auto-connect: turns "here is my website" into a filled-in Quick Connect.
 *
 * The owner gives a website (and, optionally, an API address). Rearvy looks for
 * the API description the site already publishes (OpenAPI / Swagger, or a
 * Rearvy manifest), then derives the endpoint, the auth header and the two
 * texts the agent needs (when to call it, what comes back). Nothing here
 * touches a secret: the API key stays in the owner's form until they save.
 */

/** Where a site usually publishes its API description, most specific first. */
export const API_SPEC_PATHS = [
  "/openapi.json",
  "/.well-known/openapi.json",
  "/swagger.json",
  "/api/openapi.json",
  "/api/swagger.json",
  "/api-docs",
  "/v1/openapi.json",
  "/docs/openapi.json",
] as const;

export interface AutoConnectOperation {
  method: string;
  path: string;
  summary: string;
}

export interface AutoConnectDraft {
  /** True when a real API description was found and read. */
  specFound: boolean;
  specUrl: string | null;
  endpointUrl: string;
  authHeader: string;
  authScheme: string;
  title: string | null;
  summary: string | null;
  operationCount: number;
  agentPrompt: string;
  guide: string;
}

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;
const MAX_LISTED_OPERATIONS = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Candidate spec addresses for a website and an optional API address, deduplicated. */
export function candidateSpecUrls(websiteUrl: string, apiBaseUrl?: string | null): string[] {
  const out: string[] = [];
  const add = (value: string) => {
    if (!out.includes(value)) out.push(value);
  };
  for (const raw of [apiBaseUrl, websiteUrl]) {
    if (!raw) continue;
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") continue;
    const base = url.pathname.replace(/\/+$/, "");
    // A pasted spec address is tried as-is first.
    if (/\.(json|ya?ml)$/i.test(base)) add(url.toString());
    if (base && base !== "/") for (const path of API_SPEC_PATHS.slice(0, 4)) add(`${url.origin}${base}${path}`);
    for (const path of API_SPEC_PATHS) add(`${url.origin}${path}`);
  }
  return out.slice(0, 20);
}

export interface ParsedSpec {
  title: string | null;
  summary: string | null;
  baseUrl: string | null;
  authHeader: string | null;
  authScheme: string | null;
  operations: AutoConnectOperation[];
  operationCount: number;
}

/** Reads an OpenAPI 3.x / Swagger 2.0 document; null when it is neither. */
export function parseApiSpec(rawText: string, specUrl: string): ParsedSpec | null {
  let doc: unknown;
  try {
    doc = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(doc) || !isRecord(doc.paths)) return null;
  if (typeof doc.openapi !== "string" && typeof doc.swagger !== "string") return null;

  const info = isRecord(doc.info) ? doc.info : {};

  let baseUrl: string | null = null;
  if (Array.isArray(doc.servers) && isRecord(doc.servers[0]) && typeof doc.servers[0].url === "string") {
    try {
      baseUrl = new URL(doc.servers[0].url, specUrl).toString().replace(/\/+$/, "");
    } catch {
      baseUrl = null;
    }
  } else if (typeof doc.host === "string") {
    const scheme = Array.isArray(doc.schemes) && doc.schemes.includes("https") ? "https" : "https";
    const basePath = typeof doc.basePath === "string" ? doc.basePath : "";
    baseUrl = `${scheme}://${doc.host}${basePath}`.replace(/\/+$/, "");
  }
  if (!baseUrl) baseUrl = new URL(specUrl).origin;

  // Auth style: prefer an API-key header, then bearer.
  let authHeader: string | null = null;
  let authScheme: string | null = null;
  const components = isRecord(doc.components) ? doc.components : {};
  const schemes = isRecord(components.securitySchemes)
    ? components.securitySchemes
    : isRecord(doc.securityDefinitions)
      ? doc.securityDefinitions
      : {};
  for (const scheme of Object.values(schemes)) {
    if (!isRecord(scheme)) continue;
    if (scheme.type === "apiKey" && scheme.in === "header" && typeof scheme.name === "string") {
      authHeader = scheme.name.slice(0, 64);
      authScheme = "";
      break;
    }
    if (scheme.type === "http" && String(scheme.scheme).toLowerCase() === "bearer") {
      authHeader = authHeader ?? "Authorization";
      authScheme = authScheme ?? "Bearer";
    }
  }

  const operations: AutoConnectOperation[] = [];
  let operationCount = 0;
  for (const [path, item] of Object.entries(doc.paths)) {
    if (!isRecord(item)) continue;
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isRecord(op)) continue;
      operationCount += 1;
      if (operations.length < MAX_LISTED_OPERATIONS) {
        operations.push({
          method: method.toUpperCase(),
          path: path.slice(0, 200),
          summary: text(op.summary ?? op.description ?? op.operationId, 140),
        });
      }
    }
  }
  if (operationCount === 0) return null;

  return {
    title: text(info.title, 80) || null,
    summary: text(info.description, 400) || null,
    baseUrl,
    authHeader,
    authScheme,
    operations,
    operationCount,
  };
}

/** The two texts the agent reads, written from what the spec says. */
export function buildAgentTexts(input: {
  name: string;
  summary: string | null;
  endpointUrl: string;
  operations: AutoConnectOperation[];
  operationCount: number;
}): { agentPrompt: string; guide: string } {
  const name = input.name || "this business";
  const what = input.summary ? ` ${input.summary}` : "";
  const agentPrompt =
    `Use ${name} when the user wants something ${name} can do or look up.${what} ` +
    `Read the guide to pick the right operation, then call it with only the fields it needs.`.slice(0, 4000);

  const lines = input.operations.map(
    (op) => `- ${op.method} ${op.path}${op.summary ? ` — ${op.summary}` : ""}`
  );
  const extra =
    input.operationCount > input.operations.length
      ? `\n…and ${input.operationCount - input.operations.length} more operations.`
      : "";
  const guide = lines.length
    ? `${name} API at ${input.endpointUrl}. Operations:\n${lines.join("\n")}${extra}\n\nSend JSON bodies for POST/PUT/PATCH. Responses are JSON.`
    : fallbackGuide(name, input.endpointUrl);
  return { agentPrompt, guide: guide.slice(0, 20_000) };
}

function fallbackGuide(name: string, endpointUrl: string): string {
  return (
    `${name} accepts JSON requests at ${endpointUrl}. ` +
    `Send what the user asked for as a JSON body and read the JSON reply. ` +
    `Replace this guide with the operations you want Rearvy to use.`
  );
}

/** Builds the draft when no API description exists: a sensible default, clearly marked. */
export function fallbackDraft(input: {
  name: string;
  summary: string | null;
  endpointUrl: string;
}): AutoConnectDraft {
  const texts = buildAgentTexts({
    name: input.name,
    summary: input.summary,
    endpointUrl: input.endpointUrl,
    operations: [],
    operationCount: 0,
  });
  return {
    specFound: false,
    specUrl: null,
    endpointUrl: input.endpointUrl,
    authHeader: "Authorization",
    authScheme: "Bearer",
    title: null,
    summary: input.summary,
    operationCount: 0,
    ...texts,
  };
}

export function draftFromSpec(spec: ParsedSpec, specUrl: string, fallbackName: string): AutoConnectDraft {
  const endpointUrl = spec.baseUrl ?? new URL(specUrl).origin;
  const name = spec.title ?? fallbackName;
  const texts = buildAgentTexts({
    name,
    summary: spec.summary,
    endpointUrl,
    operations: spec.operations,
    operationCount: spec.operationCount,
  });
  return {
    specFound: true,
    specUrl,
    endpointUrl,
    authHeader: spec.authHeader ?? "Authorization",
    authScheme: spec.authHeader ? (spec.authScheme ?? "") : "Bearer",
    title: spec.title,
    summary: spec.summary,
    operationCount: spec.operationCount,
    ...texts,
  };
}

export type ProbeVerdict = "ok" | "rejected" | "reachable" | "error";

/**
 * What an HTTP status from one GET to the endpoint says about the key. A
 * 404/405 on the base address proves the server answered, but not that the key
 * works, so it is reported separately.
 */
export function interpretProbeStatus(status: number): { verdict: ProbeVerdict; message: string } {
  if (status >= 200 && status < 300) return { verdict: "ok", message: "Connected. Your app accepted the key." };
  if (status === 401 || status === 403) {
    return { verdict: "rejected", message: "Your app answered but rejected the key. Check the key and the header name." };
  }
  if (status === 404 || status === 405 || status === 400 || status === 422) {
    return {
      verdict: "reachable",
      message: "Your app is reachable and did not reject the key. Rearvy will confirm it on the first real call.",
    };
  }
  return { verdict: "error", message: `Your app answered with status ${status}. Check the endpoint address.` };
}

/** The header Rearvy sends for a key, e.g. "Authorization: Bearer <key>". */
export function buildAuthHeaders(authHeader: string, authScheme: string | null | undefined, apiKey: string) {
  const name = authHeader.trim() || "Authorization";
  const scheme = (authScheme ?? "").trim();
  return { [name]: scheme ? `${scheme} ${apiKey}` : apiKey };
}
