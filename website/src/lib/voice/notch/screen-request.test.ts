import assert from "node:assert/strict";
import test from "node:test";
import { SCREEN_REQUEST_TYPE, planScreenFollowUp, replyRequestsScreen, screenFollowUpText } from "./screen-request";

const lookPart = { type: "tool-lookAtScreen", output: { type: SCREEN_REQUEST_TYPE } };

test("a finished lookAtScreen tool part is recognised", () => {
  assert.equal(replyRequestsScreen([{ type: "text", text: "Let me look." }, lookPart]), true);
});

test("other tool results and plain text are not", () => {
  assert.equal(replyRequestsScreen([{ type: "text", text: "hi" }]), false);
  assert.equal(replyRequestsScreen([{ type: "tool-setReminder", output: { ok: true } }]), false);
  assert.equal(replyRequestsScreen([{ type: "tool-lookAtScreen", input: {} }]), false, "not finished yet");
  assert.equal(replyRequestsScreen([null, "x", { output: null }]), false);
  assert.equal(replyRequestsScreen(undefined), false);
});

test("the original request is repeated when the model asked to look", () => {
  const messages = [
    { role: "user", parts: [{ type: "text", text: "which model is selected here?" }] },
    { role: "assistant", parts: [lookPart] },
  ];
  assert.equal(planScreenFollowUp(messages), "which model is selected here?");
});

test("nothing is repeated without a request to look, or once a picture was attached", () => {
  const ask = { role: "user", parts: [{ type: "text", text: "hello" }] };
  assert.equal(planScreenFollowUp([ask, { role: "assistant", parts: [{ type: "text", text: "hi" }] }]), null);
  assert.equal(planScreenFollowUp([ask]), null);
  assert.equal(planScreenFollowUp([]), null);
  const withPicture = {
    role: "user",
    parts: [{ type: "text", text: "which model?" }, { type: "file", mediaType: "image/png", url: "data:image/png;base64,AA==" }],
  };
  assert.equal(planScreenFollowUp([withPicture, { role: "assistant", parts: [lookPart] }]), null, "no loop");
});

test("the follow-up repeats the original request", () => {
  assert.ok(screenFollowUpText("which model is selected").endsWith("which model is selected"));
});
