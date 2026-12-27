import { isPlainObject } from "./json";

/**
 * Converts an exported n8n workflow (the JSON n8n produces from "Download")
 * into a Rearvy automation definition. This is a translation of a data
 * format, not a runtime: only n8n's core nodes that have a faithful Rearvy
 * equivalent are converted. Anything else becomes a "Stop and fail" placeholder
 * so the draft fails loudly instead of silently skipping a step, and is listed
 * in the report so it can be rebuilt with Rearvy's own tools.
 */

type Json = Record<string, unknown>;

export type N8nImportReport = {
  converted: number;
  total: number;
  unsupported: Array<{ name: string; type: string; reason: string }>;
  warnings: string[];
};

export type N8nImport = {
  name: string;
  nodes: Json[];
  connections: Json[];
  settings: Json;
  report: N8nImportReport;
};

const TYPE_PREFIX = /^(n8n-nodes-base|@n8n\/n8n-nodes-langchain)\./;

function short(type: string) {
  return type.replace(TYPE_PREFIX, "");
}

/** n8n marks expressions with a leading "=". Everything else is literal text. */
export function convertValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  if (value.startsWith("=")) return convertExpression(value.slice(1));
  return value.includes("{{") ? value.replace(/\{\{/g, "\\{{") : value;
}

export function convertExpression(text: string): string {
  return text
    .replace(/\.toFormat\(/g, ".format(")
    .replace(/\$items\(\s*(['"])(.+?)\1\s*\)/g, '$("$2").all()')
    .replace(/\$execution\.id/g, "$run.id")
    .replace(/\$workflow\.id/g, "$workflow.id")
    .replace(/\bDateTime\.now\(\)/g, "$now")
    .replace(/\$now\.toISO\(\)/g, "$now.toISO()")
    .replace(/\.toISODate\(\)/g, ".toDate()")
    .replace(/\.isEmpty\(\)/g, ".isEmpty()");
}

function deepConvert(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(deepConvert);
  if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, deepConvert(v)]));
  return convertValue(value);
}

const STRING_OPS: Record<string, string> = {
  equal: "equals", equals: "equals", notEqual: "notEquals", notEquals: "notEquals",
  contains: "contains", notContains: "notContains", startsWith: "startsWith", notStartsWith: "__not_starts",
  endsWith: "endsWith", notEndsWith: "__not_ends", regex: "matches", notRegex: "__not_regex",
  isEmpty: "isEmpty", empty: "isEmpty", isNotEmpty: "isNotEmpty", notEmpty: "isNotEmpty",
  exists: "exists", notExists: "notExists", true: "isTrue", false: "isFalse",
  larger: "gt", largerEqual: "gte", smaller: "lt", smallerEqual: "lte",
  gt: "gt", gte: "gte", lt: "lt", lte: "lte", after: "after", before: "before",
  isTrue: "isTrue", isFalse: "isFalse",
};

type Converted = { conditions: Json[]; combinator: "and" | "or"; warnings: string[] };

function convertConditions(raw: unknown): Converted {
  const warnings: string[] = [];
  const out: Json[] = [];
  const conditions = isPlainObject(raw) ? raw : {};
  let combinator: "and" | "or" = "and";

  const push = (left: unknown, op: string, right: unknown) => {
    const mapped = STRING_OPS[op];
    if (!mapped || mapped.startsWith("__")) {
      warnings.push(`Condition operator '${op}' has no direct equivalent and was skipped.`);
      return;
    }
    out.push({ left: convertValue(left), operator: mapped, ...(right !== undefined ? { right: convertValue(right) } : {}) });
  };

  if (Array.isArray(conditions.conditions)) {
    combinator = conditions.combinator === "or" ? "or" : "and";
    for (const c of conditions.conditions) {
      if (!isPlainObject(c)) continue;
      const operator = isPlainObject(c.operator) ? c.operator : {};
      push(c.leftValue, String(operator.operation ?? "equals"), c.rightValue);
    }
  } else {
    combinator = conditions.combineOperation === "any" || (isPlainObject(conditions) && (conditions as Json).combineOperation === "or") ? "or" : "and";
    for (const [kind, list] of Object.entries(conditions)) {
      if (!Array.isArray(list)) continue;
      for (const c of list) {
        if (!isPlainObject(c)) continue;
        const op = String(c.operation ?? (kind === "boolean" ? "equal" : "equal"));
        push(c.value1, op, c.value2);
      }
    }
  }
  return { conditions: out, combinator, warnings };
}

function methodOf(value: unknown) {
  const m = String(value ?? "GET").toUpperCase();
  return ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(m) ? m : "GET";
}

function nameValueList(list: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const entry of Array.isArray(list) ? list : []) {
    if (isPlainObject(entry) && typeof entry.name === "string") out[entry.name] = convertValue(entry.value);
  }
  return out;
}

function scheduleFrom(parameters: Json): { params: Json | null; warning?: string } {
  const rule = isPlainObject(parameters.rule) ? parameters.rule : {};
  const interval = Array.isArray(rule.interval) ? rule.interval[0] : null;
  if (!isPlainObject(interval)) return { params: null, warning: "The schedule could not be read; set it again." };
  const field = String(interval.field ?? "days");
  const hh = String(Number(interval.triggerAtHour ?? 9)).padStart(2, "0");
  const mm = String(Number(interval.triggerAtMinute ?? 0)).padStart(2, "0");
  switch (field) {
    case "seconds":
      return { params: { mode: "interval", everyMinutes: 1 }, warning: "Second-level schedules are rounded up to every minute." };
    case "minutes": return { params: { mode: "interval", everyMinutes: Number(interval.minutesInterval ?? 15) } };
    case "hours": return { params: { mode: "interval", everyMinutes: Number(interval.hoursInterval ?? 1) * 60 } };
    case "days": return { params: { mode: "daily", time: `${hh}:${mm}` } };
    case "weeks": {
      const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
      const days = (Array.isArray(interval.triggerAtDay) ? interval.triggerAtDay : [1]).map((d) => names[Number(d)] ?? "mon");
      return { params: { mode: "weekly", days, time: `${hh}:${mm}` } };
    }
    case "months": return { params: { mode: "monthly", dayOfMonth: Number(interval.triggerAtDayOfMonth ?? 1), time: `${hh}:${mm}` } };
    case "cronExpression": return { params: { mode: "cron", cron: String(interval.expression ?? "0 9 * * *") } };
    default: return { params: null, warning: `Unsupported schedule field '${field}'.` };
  }
}

type NodeConversion =
  | { type: string; parameters: Json; warnings?: string[]; ports?: string[]; publish?: boolean }
  | { unsupported: string };

function convertNode(type: string, parameters: Json, typeVersion: number): NodeConversion {
  const kind = short(type);
  const p = deepConvert(parameters) as Json;
  switch (kind) {
    case "manualTrigger":
    case "start":
      return { type: "trigger.manual", parameters: {} };
    case "scheduleTrigger": {
      const { params, warning } = scheduleFrom(parameters);
      return params ? { type: "trigger.schedule", parameters: params, warnings: warning ? [warning] : [] } : { unsupported: warning ?? "Unreadable schedule." };
    }
    case "cron": return { unsupported: "The legacy Cron node; recreate the schedule with a Schedule trigger." };
    case "webhook":
      return {
        type: "trigger.webhook",
        parameters: { method: methodOf(parameters.httpMethod ?? "POST") === "GET" ? "GET" : methodOf(parameters.httpMethod ?? "POST"), auth: "none", responseMode: parameters.responseMode === "lastNode" ? "last_node" : "immediate" },
        warnings: [`n8n webhook path '${String(parameters.path ?? "")}' is not used; Rearvy creates its own private URL when the automation is activated.`],
      };
    case "noOp": return { type: "core.noop", parameters: {} };
    case "if": {
      const c = convertConditions(parameters.conditions);
      if (c.conditions.length === 0) return { unsupported: "The If conditions could not be converted." };
      return { type: "core.if", parameters: { conditions: c.conditions, combinator: c.combinator }, warnings: c.warnings };
    }
    case "filter": {
      const c = convertConditions(parameters.conditions);
      if (c.conditions.length === 0) return { unsupported: "The Filter conditions could not be converted." };
      return { type: "core.filter", parameters: { conditions: c.conditions, combinator: c.combinator }, warnings: c.warnings };
    }
    case "switch": {
      const rules: Json[] = [];
      const warnings: string[] = [];
      const values = isPlainObject(parameters.rules) && Array.isArray(parameters.rules.values) ? parameters.rules.values : null;
      if (values) {
        values.forEach((rule, i) => {
          if (!isPlainObject(rule)) return;
          const c = convertConditions(rule.conditions);
          warnings.push(...c.warnings);
          rules.push({ name: String(rule.outputKey || `rule_${i + 1}`), conditions: c.conditions, combinator: c.combinator });
        });
      } else if (isPlainObject(parameters.rules) && Array.isArray(parameters.rules.rules)) {
        parameters.rules.rules.forEach((rule, i) => {
          if (!isPlainObject(rule)) return;
          rules.push({ name: `rule_${i + 1}`, conditions: [{ left: convertValue(parameters.value1), operator: STRING_OPS[String(rule.operation ?? "equal")] ?? "equals", right: convertValue(rule.value2) }] });
        });
      }
      if (rules.length === 0 || rules.some((r) => (r.conditions as Json[]).length === 0)) return { unsupported: "The Switch rules could not be converted." };
      const fallback = isPlainObject(parameters.options) ? parameters.options.fallbackOutput === "extra" : parameters.fallbackOutput === "extra";
      return { type: "core.switch", parameters: { rules, fallback }, warnings };
    }
    case "set": {
      const fields: Json[] = [];
      if (isPlainObject(parameters.assignments) && Array.isArray(parameters.assignments.assignments)) {
        for (const a of parameters.assignments.assignments) {
          if (!isPlainObject(a)) continue;
          const t = String(a.type ?? "string");
          fields.push({ name: String(a.name), value: convertValue(a.value), type: ["string", "number", "boolean"].includes(t) ? t : t === "array" ? "array" : t === "object" ? "json" : "auto" });
        }
      } else if (isPlainObject(parameters.values)) {
        for (const [t, list] of Object.entries(parameters.values)) {
          for (const [name, value] of Object.entries(nameValueList(list))) fields.push({ name, value, type: ["string", "number", "boolean"].includes(t) ? t : "auto" });
        }
      }
      if (fields.length === 0) return { unsupported: "The Set node's fields could not be converted." };
      const keepOnly = parameters.keepOnlySet === true || parameters.includeOtherFields === false || (isPlainObject(parameters.options) && parameters.options.includeOtherFields === false);
      return { type: "data.set", parameters: { fields, keepOnlySet: keepOnly } };
    }
    case "merge": {
      const mode = String(parameters.mode ?? "append");
      if (mode === "append") return { type: "core.merge", parameters: { mode: "append" } };
      if (mode === "combine" || mode === "mergeByPosition") {
        const by = String(parameters.combinationMode ?? parameters.combineBy ?? "mergeByPosition");
        if (by === "mergeByFields" && isPlainObject(parameters.mergeByFields) && Array.isArray(parameters.mergeByFields.values)) {
          const f = parameters.mergeByFields.values[0];
          if (isPlainObject(f)) return { type: "core.merge", parameters: { mode: "combine_by_key", key1: String(f.field1), key2: String(f.field2), joinType: "inner" } };
        }
        if (by === "multiplex") return { type: "core.merge", parameters: { mode: "cross_join" } };
        return { type: "core.merge", parameters: { mode: "combine_by_position" } };
      }
      if (mode === "chooseBranch") return { type: "core.merge", parameters: { mode: "choose_input", input: String(parameters.output) === "input2" ? 2 : 1 } };
      return { unsupported: `Merge mode '${mode}'.` };
    }
    case "wait": {
      const resume = String(parameters.resume ?? "timeInterval");
      if (resume === "specificTime") return { type: "core.wait", parameters: { mode: "until", until: convertValue(parameters.dateTime) } };
      if (resume === "timeInterval") return { type: "core.wait", parameters: { mode: "duration", amount: Number(parameters.amount ?? 1), unit: ["seconds", "minutes", "hours", "days"].includes(String(parameters.unit)) ? String(parameters.unit) : "hours" } };
      return { unsupported: `Wait resume mode '${resume}' (it waits for a webhook or form).` };
    }
    case "stopAndError": return { type: "core.stop_error", parameters: { message: String(p.errorMessage ?? p.message ?? "Stopped") } };
    case "limit": return { type: "data.limit", parameters: { maxItems: Number(p.maxItems ?? 1), from: String(p.keep) === "lastItems" ? "last" : "first" } };
    case "sort": {
      const list = isPlainObject(p.sortFieldsUi) && Array.isArray(p.sortFieldsUi.sortField) ? p.sortFieldsUi.sortField : [];
      const by = list.filter(isPlainObject).map((f) => ({ field: String(f.fieldName), order: String(f.order) === "descending" ? "desc" : "asc" }));
      return by.length ? { type: "data.sort", parameters: { by } } : { unsupported: "The Sort fields could not be converted." };
    }
    case "removeDuplicates": {
      const fields = typeof p.fieldsToCompare === "string" && p.fieldsToCompare ? String(p.fieldsToCompare).split(",").map((s) => s.trim()) : [];
      return { type: "data.dedupe", parameters: { mode: "within_run", fields } };
    }
    case "splitOut": return { type: "data.split_out", parameters: { field: String(p.fieldToSplitOut ?? ""), includeOtherFields: String((p.include as string) ?? "noOtherFields") !== "noOtherFields" } };
    case "aggregate": return { type: "data.aggregate", parameters: { outputField: String(p.destinationFieldName ?? "data") } };
    case "httpRequest": {
      const method = methodOf(parameters.method);
      const query = parameters.sendQuery === true && isPlainObject(p.queryParameters) ? nameValueList(p.queryParameters.parameters) : {};
      const headers = parameters.sendHeaders === true && isPlainObject(p.headerParameters) ? nameValueList(p.headerParameters.parameters) : {};
      const warnings: string[] = [];
      let bodyType = "none";
      let body: unknown;
      if (parameters.sendBody === true) {
        if (typeof p.jsonBody === "string") {
          bodyType = "json";
          try { body = JSON.parse(String(parameters.jsonBody).replace(/^=/, "")); } catch { body = p.jsonBody; warnings.push("The JSON body contains expressions; check it."); }
        } else if (isPlainObject(p.bodyParameters)) {
          bodyType = "form";
          body = nameValueList(p.bodyParameters.parameters);
        }
      }
      if (parameters.authentication && parameters.authentication !== "none") {
        warnings.push("n8n credentials are not imported. Store the token with automationSecrets and set auth/authSecret on this request.");
      }
      return {
        type: "app.http",
        parameters: { method, url: String(p.url ?? ""), query, headers, bodyType, ...(body !== undefined ? { body } : {}), output: "body" },
        warnings,
      };
    }
    case "executeWorkflow": return { unsupported: "Execute Workflow refers to an n8n workflow id; rebuild it with Run another automation." };
    case "slack":
      return String(parameters.operation ?? "post") === "post" || parameters.resource === "message"
        ? { type: "app.tool", parameters: { tool: "sendSlackMessage", arguments: { channel: String((isPlainObject(p.channelId) ? p.channelId.value : p.channelId) ?? ""), text: String(p.text ?? "") } }, publish: true, warnings: ["Slack posts need your approval in Rearvy; an approval step was added before it."] }
        : { unsupported: "Only posting a Slack message is converted." };
    case "gmail": {
      const op = String(parameters.operation ?? "getAll");
      if (op === "getAll" || op === "get") return { type: "app.tool", parameters: { tool: "getRecentGmailMessages", arguments: { limit: Math.min(Number(p.limit ?? 10), 25), days: 7 }, resultPath: "messages", splitResult: true }, warnings: ["Reads Rearvy's synced Gmail messages; filters were not carried over."] };
      if (op === "create" || op === "draft") return { type: "app.tool", parameters: { tool: "prepareGmailMessage", arguments: { to: [String(p.sendTo ?? "")], subject: String(p.subject ?? ""), body: String(p.message ?? "") } } };
      if (op === "send") return { type: "app.tool", parameters: { tool: "sendGmailMessage", arguments: { to: [String(p.sendTo ?? "")], subject: String(p.subject ?? ""), body: String(p.message ?? "") } }, publish: true, warnings: ["Sending email needs your approval in Rearvy; an approval step was added before it."] };
      return { unsupported: `Gmail operation '${op}'.` };
    }
    case "code":
    case "function":
    case "functionItem":
      return { unsupported: "Code nodes run arbitrary JavaScript, which Rearvy automations do not allow. Express the logic with Edit fields and {{ expressions }}, or call a Rearvy tool." };
    default:
      return { unsupported: `The n8n node '${kind}' has no Rearvy equivalent yet.` };
  }
  void typeVersion;
}

function cleanName(name: string, used: Set<string>): string {
  let base = name.replace(/[^\p{L}\p{N} _\-.():#&'?!,/+%@]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 70) || "Step";
  if (!/^[\p{L}\p{N}]/u.test(base)) base = `Step ${base}`;
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) candidate = `${base} ${n++}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

export function convertN8nWorkflow(input: unknown): N8nImport | { error: string } {
  if (!isPlainObject(input) || !Array.isArray(input.nodes)) {
    return { error: "That is not an n8n workflow export: it needs a 'nodes' list." };
  }
  const warnings: string[] = [];
  const unsupported: N8nImportReport["unsupported"] = [];
  const used = new Set<string>();
  const nameMap = new Map<string, string>();
  const outNodes: Json[] = [];
  const portMap = new Map<string, string[]>();
  const publishNodes = new Set<string>();
  let converted = 0;

  const sourceNodes = input.nodes.filter(isPlainObject);
  for (const node of sourceNodes) nameMap.set(String(node.name), cleanName(String(node.name ?? "Step"), used));

  for (const node of sourceNodes) {
    const original = String(node.name);
    const name = nameMap.get(original) as string;
    const type = String(node.type ?? "");
    const parameters = isPlainObject(node.parameters) ? node.parameters : {};
    const result = convertNode(type, parameters, Number(node.typeVersion ?? 1));
    const settings: Json = {};
    if (node.disabled === true) settings.disabled = true;
    if (node.retryOnFail === true) { settings.retryOnFail = true; settings.maxTries = Math.min(Number(node.maxTries ?? 3), 5); settings.waitBetweenTriesMs = Math.min(Number(node.waitBetweenTries ?? 1000), 10_000); }
    if (node.onError === "continueRegularOutput" || node.continueOnFail === true) settings.onError = "continue";
    if (node.onError === "continueErrorOutput") settings.onError = "error_output";
    if (node.alwaysOutputData === true) settings.alwaysOutputData = true;
    if (node.executeOnce === true) settings.executeOnce = true;

    if ("unsupported" in result) {
      unsupported.push({ name: original, type: short(type), reason: result.unsupported });
      outNodes.push({ name, type: "core.stop_error", parameters: { message: `Imported from n8n: '${original}' (${short(type)}) was not converted. ${result.unsupported}`.slice(0, 380) }, settings });
      portMap.set(original, ["main"]);
      continue;
    }
    converted += 1;
    warnings.push(...(result.warnings ?? []).map((w) => `${original}: ${w}`));
    outNodes.push({ name, type: result.type, parameters: result.parameters, ...(Object.keys(settings).length ? { settings } : {}) });
    if (result.publish) publishNodes.add(original);
    portMap.set(original, result.type === "core.if" ? ["true", "false"] : result.type === "core.switch" ? [...((result.parameters.rules as Json[]) ?? []).map((r) => String(r.name)), "fallback"] : ["main"]);
  }

  // Wire connections, translating n8n's numbered outputs into Rearvy's named ones.
  const connections: Json[] = [];
  const rawConnections = isPlainObject(input.connections) ? input.connections : {};
  for (const [from, outputs] of Object.entries(rawConnections)) {
    if (!isPlainObject(outputs) || !nameMap.has(from)) continue;
    const ports = portMap.get(from) ?? ["main"];
    const main = Array.isArray(outputs.main) ? outputs.main : [];
    main.forEach((targets, outputIndex) => {
      for (const target of Array.isArray(targets) ? targets : []) {
        if (!isPlainObject(target) || !nameMap.has(String(target.node))) continue;
        connections.push({
          from: nameMap.get(from),
          to: nameMap.get(String(target.node)),
          output: ports[outputIndex] ?? ports[0],
          input: Number(target.index ?? 0),
        });
      }
    });
    if (Object.keys(outputs).some((k) => k !== "main")) warnings.push(`${from}: connections of type ${Object.keys(outputs).filter((k) => k !== "main").join(", ")} (AI/tool wiring) were not imported.`);
  }

  // A publishing node must sit behind an approval; insert one in front of each.
  for (const original of publishNodes) {
    const name = nameMap.get(original) as string;
    const approvalName = cleanName(`Approve ${name}`, used);
    outNodes.push({ name: approvalName, type: "core.approval", parameters: { message: `Allow "${name}" to send this?`, expiresInHours: 24 } });
    for (const c of connections) {
      if (c.to === name) c.to = approvalName;
    }
    connections.push({ from: approvalName, to: name, output: "approved", input: 0 });
  }

  // Expression references use the new, cleaned names.
  const renameRefs = (value: unknown): unknown => {
    if (typeof value === "string") {
      let out = value;
      for (const [from, to] of nameMap) {
        if (from === to) continue;
        out = out.split(`$('${from}')`).join(`$('${to}')`).split(`$("${from}")`).join(`$("${to}")`).split(`$node["${from}"]`).join(`$node["${to}"]`).split(`$node['${from}']`).join(`$node['${to}']`);
      }
      return out;
    }
    if (Array.isArray(value)) return value.map(renameRefs);
    if (isPlainObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, renameRefs(v)]));
    return value;
  };
  for (const node of outNodes) node.parameters = renameRefs(node.parameters);

  if (isPlainObject(input.pinData) && Object.keys(input.pinData).length > 0) warnings.push("Pinned test data was not imported.");
  const hasTrigger = outNodes.some((n) => String(n.type).startsWith("trigger."));
  if (!hasTrigger) {
    outNodes.unshift({ name: "Start", type: "trigger.manual", parameters: {} });
    const firstTarget = outNodes.find((n) => !String(n.type).startsWith("trigger.") && !connections.some((c) => c.to === n.name));
    if (firstTarget) connections.unshift({ from: "Start", to: firstTarget.name });
    warnings.push("The workflow had no recognizable trigger; a manual trigger was added.");
  }

  const settings: Json = {};
  if (isPlainObject(input.settings) && typeof input.settings.timezone === "string") settings.timezone = input.settings.timezone;

  return {
    name: String(input.name ?? "Imported from n8n").slice(0, 100),
    nodes: outNodes,
    connections,
    settings,
    report: { converted, total: sourceNodes.length, unsupported, warnings: Array.from(new Set(warnings)).slice(0, 40) },
  };
}
