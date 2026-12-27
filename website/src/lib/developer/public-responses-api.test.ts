import assert from "node:assert/strict";
import test from "node:test";

import {
  createResponsesEventStream,
  createResponsesOutput,
  createResponsesToolSet,
  parseResponsesRequest,
  responsesToolChoice,
  toResponsesModelInput,
} from "./public-responses-api";

test("converts Responses input and tool results into model messages", () => {
  const parsed = parseResponsesRequest({
    model: "rearvy",
    instructions: "Be concise.",
    input: [
      { type: "message", role: "developer", content: [{ type: "input_text", text: "Work safely." }] },
      { type: "message", role: "user", content: [{ type: "input_text", text: "Check the files." }] },
      { type: "function_call", call_id: "call_1", name: "exec_command", arguments: '{"cmd":"pwd"}' },
      { type: "function_call_output", call_id: "call_1", output: "C:/work" },
    ],
    tools: [],
    stream: true,
    store: false,
  });

  const converted = toResponsesModelInput(parsed);
  assert.match(converted.callerSystem, /Be concise/);
  assert.match(converted.callerSystem, /Work safely/);
  assert.deepEqual(converted.messages.map((message) => message.role), ["user", "assistant", "tool"]);
});

test("keeps supplied functions client-executed and honors a named choice", () => {
  const parsed = parseResponsesRequest({
    input: "Run a command",
    tools: [
      {
        type: "function",
        name: "exec_command",
        description: "Run a command",
        parameters: { type: "object", properties: { cmd: { type: "string" } }, required: ["cmd"] },
      },
      { type: "web_search" },
    ],
    tool_choice: { type: "function", name: "exec_command" },
  });
  const tools = createResponsesToolSet(parsed);
  assert.deepEqual(Object.keys(tools ?? {}), ["exec_command"]);
  assert.deepEqual(responsesToolChoice(parsed, tools), { type: "tool", toolName: "exec_command" });
  assert.equal("execute" in (tools?.exec_command ?? {}), false);
});

test("emits Responses SSE events for text and function calls", async () => {
  const responseId = "resp_123";
  const output = createResponsesOutput({
    responseId,
    text: "Working on it.",
    toolCalls: [{ toolCallId: "call_1", toolName: "exec_command", input: { cmd: "pwd" } }],
  });
  const response = {
    id: responseId,
    object: "response",
    created_at: 123,
    status: "completed",
    model: "rearvy",
    output,
  };
  const text = await new Response(createResponsesEventStream(response)).text();

  assert.match(text, /event: response\.created/);
  assert.match(text, /event: response\.output_text\.delta/);
  assert.match(text, /event: response\.function_call_arguments\.done/);
  assert.match(text, /event: response\.completed/);
  assert.match(text, /"name":"exec_command"/);
});

test("adapts a free-form custom tool without executing it on the server", async () => {
  const parsed = parseResponsesRequest({
    input: "Patch a file",
    tools: [{ type: "custom", name: "apply_patch", description: "Apply a patch" }],
  });
  const tools = createResponsesToolSet(parsed);
  assert.ok(tools?.apply_patch);
  assert.equal("execute" in tools.apply_patch, false);

  const output = createResponsesOutput({
    responseId: "resp_custom",
    text: "",
    toolCalls: [
      { toolCallId: "call_patch", toolName: "apply_patch", input: { input: "*** Begin Patch" } },
    ],
    customToolNames: new Set(["apply_patch"]),
  });
  const text = await new Response(
    createResponsesEventStream({
      id: "resp_custom",
      object: "response",
      created_at: 123,
      status: "completed",
      model: "rearvy",
      output,
    })
  ).text();
  assert.match(text, /response\.custom_tool_call_input\.done/);
  assert.match(text, /\*\*\* Begin Patch/);
});

test("rejects stored responses because the endpoint is stateless", () => {
  assert.throws(
    () => parseResponsesRequest({ input: "hello", store: true }),
    /Stored Responses are not supported/
  );
});
