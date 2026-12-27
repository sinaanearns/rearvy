import { jsonSchema, tool, type ModelMessage, type Tool } from "ai";

import { PublicApiValidationError } from "./public-api-contracts";

const MAX_INPUT_ITEMS = 500;
const MAX_INPUT_TEXT_CHARACTERS = 250_000;
const MAX_INSTRUCTIONS_CHARACTERS = 500_000;
const MAX_OUTPUT_TOKENS = 16_384;
const MAX_TOOLS = 512;
const MAX_TOOL_SCHEMA_BYTES = 512 * 1024;
const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,127}$/;

type JsonRecord = Record<string, unknown>;

export type ParsedResponsesRequest = ReturnType<typeof parseResponsesRequest>;

export type ResponsesToolCall = {
  toolCallId: string;
  toolName: string;
  input: unknown;
};

export type ResponsesUsage = {
  input_tokens: number;
  input_tokens_details: { cached_tokens: number };
  output_tokens: number;
  output_tokens_details: { reasoning_tokens: number };
  total_tokens: number;
};

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function invalidRequest(message: string, details?: unknown): never {
  throw new PublicApiValidationError("invalid_request", message, details);
}

function boundedText(value: unknown, field: string, max = MAX_INPUT_TEXT_CHARACTERS) {
  if (typeof value !== "string") invalidRequest(`${field} must be a string.`);
  if (value.length > max) invalidRequest(`${field} cannot exceed ${max} characters.`);
  return value;
}

function parseJsonArguments(value: unknown, field: string) {
  if (isRecord(value)) return value;
  if (typeof value !== "string") invalidRequest(`${field} must be JSON text.`);
  try {
    const parsed: unknown = JSON.parse(value);
    if (!isRecord(parsed)) invalidRequest(`${field} must decode to a JSON object.`);
    return parsed;
  } catch (error) {
    if (error instanceof PublicApiValidationError) throw error;
    invalidRequest(`${field} must contain valid JSON.`);
  }
}

function textParts(candidate: JsonRecord, itemIndex: number) {
  if (typeof candidate.content === "string") {
    return [boundedText(candidate.content, `input.${itemIndex}.content`)];
  }
  if (!Array.isArray(candidate.content)) {
    invalidRequest(`input.${itemIndex}.content must be a string or an array.`);
  }

  return candidate.content.flatMap((part, partIndex) => {
    if (!isRecord(part)) {
      invalidRequest(`input.${itemIndex}.content.${partIndex} must be an object.`);
    }
    if (part.type !== "input_text" && part.type !== "output_text" && part.type !== "text") {
      invalidRequest(
        `input.${itemIndex}.content.${partIndex}.type must be input_text or output_text.`
      );
    }
    const text = boundedText(part.text, `input.${itemIndex}.content.${partIndex}.text`);
    return text ? [text] : [];
  });
}

function normalizeResponseInput(value: unknown) {
  if (typeof value === "string") {
    const text = boundedText(value, "input");
    if (!text.trim()) invalidRequest("input cannot be empty.");
    return [{ type: "message", role: "user", content: [{ type: "input_text", text }] }];
  }
  if (!Array.isArray(value) || value.length === 0) {
    invalidRequest("input must be a non-empty string or item array.");
  }
  if (value.length > MAX_INPUT_ITEMS) {
    invalidRequest(`input cannot contain more than ${MAX_INPUT_ITEMS} items.`);
  }
  return value.map((item, index) => {
    if (!isRecord(item)) invalidRequest(`input.${index} must be an object.`);
    return item;
  });
}

function parseToolChoice(value: unknown) {
  if (value === undefined || value === null || value === "auto") return "auto" as const;
  if (value === "none" || value === "required") return value;
  if (isRecord(value) && value.type === "function" && typeof value.name === "string") {
    if (!TOOL_NAME_PATTERN.test(value.name)) invalidRequest("tool_choice.name is invalid.");
    return { type: "function" as const, name: value.name };
  }
  invalidRequest("tool_choice must be auto, none, required, or a named function choice.");
}

export function parseResponsesRequest(value: unknown) {
  if (!isRecord(value)) invalidRequest("Request body must be a JSON object.");
  if (value.store === true) {
    invalidRequest("Stored Responses are not supported. Set store to false.");
  }
  if (value.previous_response_id !== undefined && value.previous_response_id !== null) {
    invalidRequest("previous_response_id is not supported; include prior items in input.");
  }

  const model =
    typeof value.model === "string" && value.model.trim() ? value.model.trim() : undefined;
  const instructions =
    value.instructions === undefined || value.instructions === null
      ? ""
      : boundedText(value.instructions, "instructions", MAX_INSTRUCTIONS_CHARACTERS);
  const maxOutputTokens =
    typeof value.max_output_tokens === "number" && Number.isFinite(value.max_output_tokens)
      ? Math.min(Math.max(Math.floor(value.max_output_tokens), 1), MAX_OUTPUT_TOKENS)
      : 8192;
  const temperature =
    typeof value.temperature === "number" && Number.isFinite(value.temperature)
      ? Math.min(Math.max(value.temperature, 0), 2)
      : undefined;
  const reasoningEffort =
    isRecord(value.reasoning) && typeof value.reasoning.effort === "string"
      ? value.reasoning.effort.trim().toLowerCase()
      : null;

  return {
    model,
    instructions,
    input: normalizeResponseInput(value.input),
    tools: Array.isArray(value.tools) ? value.tools : [],
    toolChoice: parseToolChoice(value.tool_choice),
    parallelToolCalls: value.parallel_tool_calls !== false,
    maxOutputTokens,
    temperature,
    reasoningEffort,
    stream: value.stream === true,
  };
}

/** Converts Responses input items into the AI SDK's portable message format. */
export function toResponsesModelInput(parsed: ParsedResponsesRequest) {
  const messages: ModelMessage[] = [];
  const systemParts = parsed.instructions ? [parsed.instructions] : [];
  const toolNamesByCallId = new Map<string, string>();

  parsed.input.forEach((item, index) => {
    if (item.type === "message") {
      const role = item.role;
      if (role !== "developer" && role !== "system" && role !== "user" && role !== "assistant") {
        invalidRequest(`input.${index}.role is invalid.`);
      }
      const parts = textParts(item, index);
      const content = parts.join("\n");
      if (role === "developer" || role === "system") {
        if (content) systemParts.push(content);
      } else if (content) {
        messages.push({ role, content });
      }
      return;
    }

    if (item.type === "function_call" || item.type === "custom_tool_call") {
      const callId = boundedText(item.call_id, `input.${index}.call_id`, 200).trim();
      const toolName = boundedText(item.name, `input.${index}.name`, 128).trim();
      if (!callId || !TOOL_NAME_PATTERN.test(toolName)) {
        invalidRequest(`input.${index} contains an invalid function call.`);
      }
      toolNamesByCallId.set(callId, toolName);
      messages.push({
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolCallId: callId,
            toolName,
            input:
              item.type === "custom_tool_call"
                ? { input: boundedText(item.input, `input.${index}.input`) }
                : parseJsonArguments(item.arguments, `input.${index}.arguments`),
          },
        ],
      });
      return;
    }

    if (item.type === "function_call_output" || item.type === "custom_tool_call_output") {
      const callId = boundedText(item.call_id, `input.${index}.call_id`, 200).trim();
      const toolName = toolNamesByCallId.get(callId);
      if (!toolName) {
        invalidRequest(`input.${index} has no matching function_call.`);
      }
      const output =
        typeof item.output === "string"
          ? boundedText(item.output, `input.${index}.output`)
          : JSON.stringify(item.output ?? null);
      messages.push({
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: callId,
            toolName,
            output: { type: "text", value: output },
          },
        ],
      });
      return;
    }

    // Reasoning and reference items are provider state, not user instructions.
    if (item.type === "reasoning" || item.type === "item_reference") return;
    invalidRequest(`input.${index}.type is not supported.`);
  });

  if (!messages.length) invalidRequest("input must contain at least one user or assistant item.");
  return { messages, callerSystem: systemParts.filter(Boolean).join("\n\n") };
}

/** Builds client-executed tools. No supplied tool can execute on the Rearvy server. */
export function createResponsesToolSet(parsed: ParsedResponsesRequest) {
  if (parsed.toolChoice === "none") return undefined;
  if (parsed.tools.length > MAX_TOOLS) {
    invalidRequest(`tools cannot contain more than ${MAX_TOOLS} entries.`);
  }

  const result: Record<string, Tool> = {};
  parsed.tools.forEach((candidate, index) => {
    if (!isRecord(candidate) || (candidate.type !== "function" && candidate.type !== "custom")) {
      return;
    }
    const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
    if (!TOOL_NAME_PATTERN.test(name)) invalidRequest(`tools.${index}.name is invalid.`);
    const parameters =
      candidate.type === "custom"
        ? {
            type: "object",
            properties: {
              input: {
                type: "string",
                description: "The complete free-form input for this custom tool.",
              },
            },
            required: ["input"],
            additionalProperties: false,
          }
        : isRecord(candidate.parameters)
          ? candidate.parameters
          : { type: "object", properties: {}, additionalProperties: true };
    if (Buffer.byteLength(JSON.stringify(parameters), "utf8") > MAX_TOOL_SCHEMA_BYTES) {
      invalidRequest(`tools.${index}.parameters is too large.`);
    }
    result[name] = tool({
      description:
        typeof candidate.description === "string"
          ? candidate.description.slice(0, 8_000)
          : undefined,
      inputSchema: jsonSchema(parameters as never),
    });
  });

  return Object.keys(result).length ? result : undefined;
}

export function responsesCustomToolNames(parsed: ParsedResponsesRequest) {
  return new Set(
    parsed.tools.flatMap((candidate) =>
      isRecord(candidate) &&
      candidate.type === "custom" &&
      typeof candidate.name === "string" &&
      TOOL_NAME_PATTERN.test(candidate.name)
        ? [candidate.name]
        : []
    )
  );
}

export function responsesToolChoice(parsed: ParsedResponsesRequest, tools: Record<string, Tool> | undefined) {
  if (!tools || parsed.toolChoice === "auto") return undefined;
  if (typeof parsed.toolChoice === "string") {
    return parsed.toolChoice === "required" ? ("required" as const) : ("none" as const);
  }
  const toolName = parsed.toolChoice.name;
  if (!tools[toolName]) {
    invalidRequest(`tool_choice references unknown function '${toolName}'.`);
  }
  return { type: "tool" as const, toolName };
}

export function normalizeResponsesToolCalls(value: unknown): ResponsesToolCall[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate, index) => {
    if (!isRecord(candidate)) return [];
    const toolName = typeof candidate.toolName === "string" ? candidate.toolName : "";
    const toolCallId =
      typeof candidate.toolCallId === "string" && candidate.toolCallId
        ? candidate.toolCallId
        : `call_${index}`;
    if (!TOOL_NAME_PATTERN.test(toolName)) return [];
    return [{ toolCallId, toolName, input: candidate.input ?? {} }];
  });
}

export function createResponsesOutput(input: {
  responseId: string;
  text: string;
  toolCalls: ResponsesToolCall[];
  customToolNames?: ReadonlySet<string>;
}) {
  const output: JsonRecord[] = [];
  const text = input.text.trim();
  if (text) {
    output.push({
      id: `msg_${input.responseId.slice(5)}`,
      type: "message",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text, annotations: [] }],
    });
  }
  input.toolCalls.forEach((call, index) => {
    const id = `fc_${input.responseId.slice(5)}_${index}`;
    if (input.customToolNames?.has(call.toolName)) {
      const customInput =
        isRecord(call.input) && typeof call.input.input === "string"
          ? call.input.input
          : typeof call.input === "string"
            ? call.input
            : JSON.stringify(call.input ?? {});
      output.push({
        id,
        type: "custom_tool_call",
        status: "completed",
        call_id: call.toolCallId,
        name: call.toolName,
        input: customInput,
      });
    } else {
      output.push({
        id,
        type: "function_call",
        status: "completed",
        call_id: call.toolCallId,
        name: call.toolName,
        arguments: JSON.stringify(call.input ?? {}),
      });
    }
  });
  return output;
}

export function createResponsesEventStream(response: JsonRecord) {
  const encoder = new TextEncoder();
  const output = Array.isArray(response.output) ? response.output.filter(isRecord) : [];
  const events: JsonRecord[] = [];
  let sequenceNumber = 0;
  const add = (event: JsonRecord) => events.push({ ...event, sequence_number: sequenceNumber++ });

  add({
    type: "response.created",
    response: { ...response, status: "in_progress", output: [] },
  });
  output.forEach((item, outputIndex) => {
    if (item.type === "message") {
      const content = Array.isArray(item.content) ? item.content.filter(isRecord) : [];
      const text = content
        .filter((part) => part.type === "output_text" && typeof part.text === "string")
        .map((part) => String(part.text))
        .join("");
      add({
        type: "response.output_item.added",
        output_index: outputIndex,
        item: { ...item, status: "in_progress", content: [] },
      });
      add({
        type: "response.content_part.added",
        item_id: item.id,
        output_index: outputIndex,
        content_index: 0,
        part: { type: "output_text", text: "", annotations: [] },
      });
      if (text) {
        add({
          type: "response.output_text.delta",
          item_id: item.id,
          output_index: outputIndex,
          content_index: 0,
          delta: text,
        });
      }
      add({
        type: "response.output_text.done",
        item_id: item.id,
        output_index: outputIndex,
        content_index: 0,
        text,
      });
      add({
        type: "response.content_part.done",
        item_id: item.id,
        output_index: outputIndex,
        content_index: 0,
        part: { type: "output_text", text, annotations: [] },
      });
    } else if (item.type === "function_call") {
      const argumentsText = typeof item.arguments === "string" ? item.arguments : "{}";
      add({
        type: "response.output_item.added",
        output_index: outputIndex,
        item: { ...item, status: "in_progress", arguments: "" },
      });
      add({
        type: "response.function_call_arguments.delta",
        item_id: item.id,
        output_index: outputIndex,
        delta: argumentsText,
      });
      add({
        type: "response.function_call_arguments.done",
        item_id: item.id,
        output_index: outputIndex,
        name: item.name,
        arguments: argumentsText,
      });
    } else if (item.type === "custom_tool_call") {
      const customInput = typeof item.input === "string" ? item.input : "";
      add({
        type: "response.output_item.added",
        output_index: outputIndex,
        item: { ...item, status: "in_progress", input: "" },
      });
      if (customInput) {
        add({
          type: "response.custom_tool_call_input.delta",
          item_id: item.id,
          output_index: outputIndex,
          delta: customInput,
        });
      }
      add({
        type: "response.custom_tool_call_input.done",
        item_id: item.id,
        output_index: outputIndex,
        input: customInput,
      });
    }
    add({ type: "response.output_item.done", output_index: outputIndex, item });
  });
  add({ type: "response.completed", response });

  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(
          encoder.encode(`event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`)
        );
      }
      controller.close();
    },
  });
}
