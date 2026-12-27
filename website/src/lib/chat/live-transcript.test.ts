import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLiveTranscriptState,
  mergeFinalTranscript,
  mergeLiveTranscript,
} from "./live-transcript";

test("live transcript replaces interim text as recognition improves", () => {
  let state = createLiveTranscriptState("");

  let merged = mergeLiveTranscript(state, "", "check wor");
  assert.equal(merged.input, "check wor");
  state = merged.state;

  merged = mergeLiveTranscript(state, merged.input, "check workflow");
  assert.equal(merged.input, "check workflow");
});

test("live transcript keeps text typed before the microphone starts", () => {
  const state = createLiveTranscriptState("Please ");
  const merged = mergeLiveTranscript(state, "Please ", "check the orders");

  assert.equal(merged.input, "Please check the orders");
});

test("manual edits are preserved while later speech is appended", () => {
  let state = createLiveTranscriptState("");
  let merged = mergeLiveTranscript(state, "", "check worl");
  state = merged.state;

  merged = mergeLiveTranscript(state, "check world", "check world for today");

  assert.equal(merged.input, "check world for today");
  assert.equal(merged.state.manuallyEdited, true);
});

test("final local transcription replaces the live preview when it was not edited", () => {
  let state = createLiveTranscriptState("");
  let merged = mergeLiveTranscript(state, "", "check worl");
  state = merged.state;

  merged = mergeFinalTranscript(state, merged.input, "Check workflow status");

  assert.equal(merged.input, "Check workflow status");
});

test("final transcription does not overwrite a user correction", () => {
  let state = createLiveTranscriptState("");
  let merged = mergeLiveTranscript(state, "", "check worl");
  state = merged.state;

  merged = mergeFinalTranscript(state, "check world status", "Check workflow status");

  assert.equal(merged.input, "check world status");
});
