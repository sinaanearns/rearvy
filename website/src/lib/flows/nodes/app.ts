import { containsExpression, Namespace } from "../expr";
import { isPlainObject, redactSecrets, truncate } from "../json";
import type { NodeContext, NodeTypeDef } from "../node-types";
import { p } from "../params";
import { FlowError, type FlowItem, type FlowRisk } from "../types";
import {
  asRecord,
  cloneJson,
  derive,
  getPath,
  maskSecretValues,
  secretNamesIn,
  simulatedEffect,
  toText,
} from "./helpers";

async function loadSecrets(ctx: NodeContext, extraNames: string[] = []) {
  const names = Array.from(new Set([...secretNamesIn(ctx.node.parameters), ...extraNames.filter(Boolean)]));
  if (names.length === 0) return { scope: {} as Record<string, unknown>, values: {} as Record<string, string> };
  const values = await ctx.services.secrets.resolve(names);
  const missing = names.filter((n) => values[n] === undefined);
  if (missing.length > 0) {
    throw new FlowError("validation", `Secret${missing.length > 1 ? "s" : ""} not found: ${missing.join(", ")}. Add ${missing.length > 1 ? "them" : "it"} first.`);
  }
  return { scope: { $secrets: new Namespace("$secrets", values) } as Record<string, unknown>, values };
}

// ---------------------------------------------------------------- Tool

/** Rearvy tools report failure as { error }, { ok: false, message } or { success: false }. */
export function toolFailure(result: unknown): string | null {
  if (!isPlainObject(result)) return null;
  if (typeof result.error === "string" && result.error.trim()) return result.error.trim();
  if (result.success === false || result.ok === false) {
    const detail = [result.message, result.errorCode].find((v): v is string => typeof v === "string" && v.trim() !== "");
    return detail ?? "The tool reported a failure.";
  }
  return null;
}

export const toolNode: NodeTypeDef = {
  type: "app.tool",
  label: "Rearvy tool",
  category: "app",
  description:
    "Calls one of Rearvy's own tools with the arguments you give: Gmail, Calendar, Slack, Notion, Google Drive, store and analytics data, web search and page fetch, memory, documents, and any installed connector (names starting ext_). Use the catalog's tools list for exact names, what each does and its safety class. Reads run freely; drafts and writes run unattended once the automation is activated; anything that sends or publishes outside Rearvy must sit behind an approval node. In test runs only read tools really run; the rest are described, not performed.",
  params: [
    p.str("tool", "Exact tool name, e.g. \"getRecentGmailMessages\" or \"searchWeb\". Must be a fixed name, not an expression.", { required: true, max: 120 }),
    p.obj("arguments", "Arguments for the tool, matching its input schema. Values can use {{ expressions }}.", undefined, { default: {} }),
    p.oneOf("itemMode", ["each", "once"], "each: call once per input item. once: call a single time (arguments see the first item).", { default: "each" }),
    p.str("resultPath", "Optional path inside the result to use as the output, e.g. \"messages\" or \"data.items\"."),
    p.bool("splitResult", "If the selected result is a list, output one item per element.", { default: false }),
    p.bool("mergeInput", "Keep the input item's fields and put the tool's result under 'result'.", { default: false }),
    p.num("maxItems", "At most this many input items are processed in 'each' mode.", { min: 1, max: 50, default: 20 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (typeof params.tool === "string" && containsExpression(params.tool)) issues.push("'tool' must be a fixed tool name, not an expression.");
    return issues;
  },
  risk: (params, { classifyTool }) => {
    const name = typeof params.tool === "string" ? params.tool : "";
    if (!name || containsExpression(name)) return "blocked";
    return classifyTool(name) ?? "blocked";
  },
  async execute(ctx) {
    const base = ctx.params(0);
    const name = String(base.tool);
    const info = await ctx.services.tools.describe(name);
    if (!info || info.risk === "blocked") {
      throw new FlowError("policy", `Tool '${name}' is not available to automations. Check the catalog for the tools you can use.`);
    }
    if (info.risk === "publish" && !ctx.guarded) {
      throw new FlowError("policy", `Tool '${name}' sends or publishes outside Rearvy, so it can only run behind an approval step.`);
    }
    const dryRun = simulatedEffect(ctx) && info.risk !== "read";
    const once = base.itemMode === "once";
    const maxItems = Math.min(Number(base.maxItems ?? 20), 50);
    const sources = once ? [ctx.items[0] ?? { json: {} }] : ctx.items.slice(0, maxItems);
    if (!once && ctx.items.length > maxItems) {
      throw new FlowError("limit", `Rearvy tool is set to process at most ${maxItems} items per run but received ${ctx.items.length}. Use Limit first, or raise maxItems (maximum 50).`);
    }
    const out: FlowItem[] = [];
    for (let index = 0; index < sources.length; index += 1) {
      if (ctx.signal.aborted) throw new FlowError("canceled", "The run was stopped.");
      const params = ctx.params(once ? 0 : index);
      const args = isPlainObject(params.arguments) ? params.arguments : {};
      const source = sources[index];
      let result: unknown;
      if (dryRun) {
        result = { simulated: true, tool: name, risk: info.risk, wouldCallWith: redactSecrets(args) };
      } else {
        ctx.charge("toolCalls");
        result = await ctx.services.tools.invoke(name, cloneJson(args), { signal: ctx.signal });
        const failure = toolFailure(result);
        if (failure) throw new FlowError("tool", `${name} failed: ${truncate(failure, 300)}`, { retryable: true });
      }
      const selected = params.resultPath ? getPath(result, String(params.resultPath)) : result;
      if (params.splitResult === true && Array.isArray(selected)) {
        for (const element of selected) out.push(derive(source, params.mergeInput === true ? { ...source.json, result: element } : asRecord(element)));
      } else {
        out.push(derive(source, params.mergeInput === true ? { ...source.json, result: selected ?? null } : asRecord(selected)));
      }
    }
    return {
      outputs: { main: out },
      simulated: dryRun,
      note: dryRun ? `Test run: described ${name} (${info.risk}) without calling it.` : `Called ${name} ${sources.length}x`,
    };
  },
  examples: [
    { title: "Search the web", parameters: { tool: "searchWeb", arguments: { query: "{{ $json.topic }}" }, itemMode: "each" } },
    { title: "Draft a reply", parameters: { tool: "prepareGmailMessage", arguments: { to: "{{ $json.email }}", subject: "Re: {{ $json.subject }}", body: "{{ $json.reply }}" } } },
  ],
};

// ---------------------------------------------------------------- HTTP

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;

function stringRecord(value: unknown): Record<string, string> {
  if (!isPlainObject(value)) return {};
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === null) continue;
    out[key] = typeof entry === "object" ? JSON.stringify(entry) : String(entry);
  }
  return out;
}

export const httpNode: NodeTypeDef = {
  type: "app.http",
  label: "HTTP request",
  category: "app",
  description:
    "Calls any public web API. Supports headers, query, JSON/form/text bodies, bearer/basic/header/query authentication using stored secrets ({{ $secrets.NAME }} or authSecret), pagination (next_url, page, cursor), JSON parsing, and one item per list element. Private and internal addresses are refused. GET/HEAD are reads; other methods change the other system and, in test runs, are described instead of sent. Responses over 2 MB are rejected.",
  params: [
    p.oneOf("method", HTTP_METHODS, "HTTP method.", { default: "GET" }),
    p.str("url", "Full http(s) URL. Can use {{ expressions }}.", { required: true, max: 2000 }),
    p.obj("query", "Query string parameters as an object.", undefined, { default: {} }),
    p.obj("headers", "Request headers as an object.", undefined, { default: {} }),
    p.oneOf("bodyType", ["none", "json", "form", "text"], "How to send the body.", { default: "none" }),
    p.json("body", "json/form: an object. text: a string."),
    p.oneOf("auth", ["none", "bearer", "basic", "header", "query"], "Authentication. The credential comes from the stored secret named in authSecret.", { default: "none" }),
    p.str("authSecret", "Name of the stored secret holding the token / password / key."),
    p.str("authName", "header: header name. query: parameter name. basic: the username."),
    p.oneOf("responseFormat", ["auto", "json", "text"], "How to read the response.", { default: "auto" }),
    p.oneOf("output", ["body", "full"], "body: the response body becomes the item. full: { status, ok, headers, body, url }.", { default: "body" }),
    p.num("timeoutSeconds", "Give up after this long.", { min: 1, max: 60, default: 30 }),
    p.bool("followRedirects", "Follow redirects (to public addresses only).", { default: true }),
    p.bool("ignoreStatusErrors", "Return 4xx/5xx responses as data instead of failing the node.", { default: false }),
    p.oneOf("pagination", ["none", "next_url", "page", "cursor"], "How to fetch further pages.", { default: "none" }),
    p.str("resultPath", "Path to the list inside each response, e.g. \"data.items\". Used with pagination and splitResponse."),
    p.str("nextUrlPath", "next_url: path in the response to the next page's URL."),
    p.str("pageParam", "page: the query parameter to increment.", { default: "page" }),
    p.num("startPage", "page: the first page number.", { min: 0, max: 1000, default: 1 }),
    p.str("cursorPath", "cursor: path in the response to the next cursor."),
    p.str("cursorParam", "cursor: query parameter that carries the cursor."),
    p.num("maxPages", "Most pages to fetch.", { min: 1, max: 20, default: 5 }),
    p.bool("splitResponse", "Output one item per element of the list at resultPath.", { default: false }),
    p.num("maxItems", "At most this many input items make a request.", { min: 1, max: 40, default: 20 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  validate: (params) => {
    const issues: string[] = [];
    if (typeof params.url === "string" && !containsExpression(params.url) && !/^https?:\/\//i.test(params.url)) {
      issues.push("'url' must start with http:// or https://.");
    }
    if (params.auth && params.auth !== "none" && !params.authSecret) issues.push("authSecret is required when auth is not none.");
    if ((params.auth === "header" || params.auth === "query") && !params.authName) issues.push(`authName is required when auth is ${params.auth}.`);
    if (params.pagination === "next_url" && !params.nextUrlPath) issues.push("next_url pagination needs nextUrlPath.");
    if (params.pagination === "cursor" && (!params.cursorPath || !params.cursorParam)) issues.push("cursor pagination needs cursorPath and cursorParam.");
    return issues;
  },
  risk: (params): FlowRisk => {
    const method = typeof params.method === "string" ? params.method.toUpperCase() : "GET";
    return method === "GET" || method === "HEAD" ? "read" : "write";
  },
  async execute(ctx) {
    const rawAuthSecret = ctx.node.parameters.authSecret;
    const authSecret = typeof rawAuthSecret === "string" && !containsExpression(rawAuthSecret) ? rawAuthSecret.trim() : "";
    const { scope, values } = await loadSecrets(ctx, authSecret ? [authSecret] : []);
    const secretValues = Object.values(values);
    const base = ctx.params(0, scope);
    const maxItems = Math.min(Number(base.maxItems ?? 20), 40);
    if (ctx.items.length > maxItems) {
      throw new FlowError("limit", `HTTP request is set to process at most ${maxItems} items per run but received ${ctx.items.length}. Use Limit first, or batch with Aggregate.`);
    }
    const out: FlowItem[] = [];
    let simulated = false;
    for (let index = 0; index < ctx.items.length; index += 1) {
      if (ctx.signal.aborted) throw new FlowError("canceled", "The run was stopped.");
      const params = ctx.params(index, scope);
      const source = ctx.items[index];
      const method = String(params.method || "GET").toUpperCase();
      const url = String(params.url);
      if (!/^https?:\/\//i.test(url)) throw new FlowError("validation", `The URL must start with http:// or https:// (got "${url.slice(0, 60)}").`);
      const headers = stringRecord(params.headers);
      const query = stringRecord(params.query);
      const secret = authSecret ? values[authSecret] : "";
      if (params.auth === "bearer") headers.Authorization = `Bearer ${secret}`;
      else if (params.auth === "basic") headers.Authorization = `Basic ${Buffer.from(`${params.authName ?? ""}:${secret}`).toString("base64")}`;
      else if (params.auth === "header") headers[String(params.authName)] = secret;
      else if (params.auth === "query") query[String(params.authName)] = secret;

      let body: Parameters<typeof ctx.services.http.request>[0]["body"] = { kind: "none" };
      if (params.bodyType === "json") body = { kind: "json", value: params.body ?? {} };
      else if (params.bodyType === "form") body = { kind: "form", value: stringRecord(params.body) };
      else if (params.bodyType === "text") body = { kind: "text", value: toText(params.body), contentType: "text/plain; charset=utf-8" };

      const mutating = !(method === "GET" || method === "HEAD");
      if (mutating && simulatedEffect(ctx)) {
        simulated = true;
        // The described request can carry a secret in the URL, query or body, so it is masked by value.
        out.push(derive(source, maskSecretValues({
          simulated: true,
          request: redactSecrets({ method, url, query, headers: Object.fromEntries(Object.keys(headers).map((k) => [k, "[hidden]"])), body: body.kind === "none" ? null : body }) as Record<string, unknown>,
        }, secretValues)));
        continue;
      }

      const pagesAllowed = params.pagination === "none" ? 1 : Math.min(Number(params.maxPages ?? 5), 20);
      let nextUrl = url;
      let page = Number(params.startPage ?? 1);
      let cursor: string | null = null;
      const collected: unknown[] = [];
      let last: Awaited<ReturnType<typeof ctx.services.http.request>> | null = null;
      for (let pageIndex = 0; pageIndex < pagesAllowed; pageIndex += 1) {
        ctx.charge("httpCalls");
        const pageQuery = { ...query };
        if (params.pagination === "page") pageQuery[String(params.pageParam || "page")] = String(page);
        if (params.pagination === "cursor" && cursor) pageQuery[String(params.cursorParam)] = cursor;
        last = await ctx.services.http.request({
          method,
          url: nextUrl,
          headers,
          query: pageQuery,
          body,
          timeoutMs: Math.min(Math.max(Number(params.timeoutSeconds ?? 30), 1), 60) * 1000,
          maxBytes: 2 * 1024 * 1024,
          followRedirects: params.followRedirects !== false,
          responseFormat: (params.responseFormat as "auto" | "json" | "text") ?? "auto",
          signal: ctx.signal,
        });
        if (!last.ok && params.ignoreStatusErrors !== true) {
          const snippet = truncate(toText(typeof last.body === "string" ? last.body : last.body), 200);
          throw new FlowError("http", `HTTP ${last.status} from ${new URL(nextUrl).hostname}: ${snippet}`, { retryable: last.status >= 500 || last.status === 429 });
        }
        const list = params.resultPath ? getPath(last.body, String(params.resultPath)) : last.body;
        if (params.pagination !== "none" || params.splitResponse === true) {
          if (Array.isArray(list)) collected.push(...list);
          else if (list !== undefined && list !== null) collected.push(list);
        }
        if (params.pagination === "none") break;
        if (params.pagination === "next_url") {
          const next = getPath(last.body, String(params.nextUrlPath));
          if (typeof next !== "string" || !next) break;
          nextUrl = new URL(next, nextUrl).toString();
        } else if (params.pagination === "page") {
          if (Array.isArray(list) && list.length === 0) break;
          page += 1;
        } else {
          const next = getPath(last.body, String(params.cursorPath));
          if (next === undefined || next === null || next === "") break;
          cursor = String(next);
        }
      }
      if (!last) continue;
      if (params.pagination !== "none" || params.splitResponse === true) {
        if (params.splitResponse === true) {
          for (const element of collected) out.push(derive(source, maskSecretValues(asRecord(element), secretValues)));
        } else {
          out.push(derive(source, maskSecretValues({ data: collected, pages: pagesAllowed, status: last.status }, secretValues)));
        }
      } else if (params.output === "full") {
        out.push(derive(source, maskSecretValues({ status: last.status, ok: last.ok, headers: last.headers, body: last.body, url: last.url }, secretValues)));
      } else {
        out.push(derive(source, maskSecretValues(asRecord(last.body), secretValues)));
      }
    }
    return { outputs: { main: out }, simulated, note: simulated ? "Test run: described the request without sending it." : undefined };
  },
  examples: [
    { title: "Fetch JSON", parameters: { method: "GET", url: "https://api.example.com/items", query: { limit: 20 }, resultPath: "items", splitResponse: true } },
    { title: "Authenticated POST", parameters: { method: "POST", url: "https://api.example.com/leads", bodyType: "json", body: { email: "{{ $json.email }}" }, auth: "bearer", authSecret: "EXAMPLE_API_KEY" } },
  ],
};

// ---------------------------------------------------------------- Notify

export const notifyNode: NodeTypeDef = {
  type: "app.notify",
  label: "Tell me in chat",
  category: "app",
  description:
    "Posts a message to the owner in Rearvy chat (the chat this automation was created in, or a new one) and sends a notification. Use it to report results, alerts and summaries. mode 'once' sends one message for the whole run; 'each' sends one per item (at most maxMessages). In test runs the message is shown in the run result instead of being sent.",
  params: [
    p.str("title", "Short headline.", { default: "Automation update", max: 120 }),
    p.str("message", "The message. Can use {{ expressions }}; Markdown is fine.", { required: true, max: 4000 }),
    p.oneOf("severity", ["info", "success", "warning"], "How it is flagged.", { default: "info" }),
    p.oneOf("mode", ["once", "each"], "once: a single message. each: one per item.", { default: "once" }),
    p.num("maxMessages", "For each: the most messages to send.", { min: 1, max: 5, default: 3 }),
  ],
  inputs: 1,
  outputs: () => ["main"],
  risk: () => "draft",
  async execute(ctx) {
    const base = ctx.params(0);
    const count = base.mode === "each" ? Math.min(ctx.items.length, Number(base.maxMessages ?? 3)) : 1;
    const results: FlowItem[] = [];
    const dry = simulatedEffect(ctx);
    for (let index = 0; index < count; index += 1) {
      const params = ctx.params(base.mode === "each" ? index : 0);
      const title = toText(params.title || "Automation update").slice(0, 120);
      const message = toText(params.message).slice(0, 4000);
      if (!message.trim()) throw new FlowError("validation", "The message is empty.");
      const source = ctx.items[base.mode === "each" ? index : 0];
      if (dry) {
        results.push(derive(source, { ...(source?.json ?? {}), notified: false, wouldSend: { title, message } }));
        continue;
      }
      ctx.charge("notifications");
      const sent = await ctx.services.notify.send({
        runId: ctx.run.id,
        flowId: ctx.run.flowId,
        flowName: ctx.run.flowName,
        nodeName: ctx.node.name,
        title,
        message,
        severity: (params.severity as "info" | "success" | "warning") ?? "info",
        dedupeKey: `${ctx.run.id}:${ctx.node.name}:${index}`,
        chatId: ctx.run.originChatId,
      });
      results.push(derive(source, { ...(source?.json ?? {}), notified: sent.delivered, chatId: sent.chatId, messageId: sent.messageId }));
    }
    if (ctx.items.length > count && base.mode === "each") results.push(...ctx.items.slice(count));
    return { outputs: { main: results.length > 0 ? results : ctx.items }, simulated: dry, note: dry ? "Test run: message shown, not sent." : `Sent ${count} message${count === 1 ? "" : "s"}` };
  },
  examples: [{ title: "Daily digest", parameters: { title: "Daily revenue", message: "Yesterday: {{ $json.total }}", severity: "info" } }],
};

export const APP_NODES: NodeTypeDef[] = [toolNode, httpNode, notifyNode];
