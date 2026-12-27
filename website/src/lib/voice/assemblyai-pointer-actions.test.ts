import assert from "node:assert/strict";
import test from "node:test";
import { AssemblyAiVoiceAgentSession } from "./assemblyai-voice-agent";

/** Exercise real voice event handling; no microphone, account or network is used. */
async function withVoiceSession(run: (harness: {
  receive: (event: Record<string, unknown>) => void;
  flush: () => Promise<void>;
  requests: string[];
  transcripts: Array<string | undefined>;
}) => Promise<void>) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { setTimeout: () => 1, clearTimeout: () => undefined, removeEventListener: () => undefined },
  });
  const requests: string[] = [];
  const transcripts: Array<string | undefined> = [];
  const session = new AssemblyAiVoiceAgentSession({
    onState: () => undefined, onError: () => undefined, onEnded: () => undefined,
    onRearvyRequest: async (request, transcript) => {
      requests.push(request);
      transcripts.push(transcript);
      return { status: "review-required" };
    },
  });
  const internal = session as unknown as {
    handleMessage: (raw: string) => void;
    toolQueue: Promise<void>;
  };
  try {
    await run({ receive: event => internal.handleMessage(JSON.stringify(event)), flush: () => internal.toolQueue, requests, transcripts });
  } finally {
    session.stop();
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
}

const call = (id: string, request: string) => ({
  type: "tool.call", call_id: id, name: "ask_rearvy", arguments: { request },
});

test("navigation retains preview even if the model drops it and consumes the final transcript once", async () => {
  await withVoiceSession(async ({ receive, flush, transcripts }) => {
    receive({ type: "transcript.user", text: "Preview scroll down." });
    receive(call("preview", "Scroll down"));
    receive(call("duplicate", "Scroll down"));
    receive({ type: "input.speech.started" });
    receive({ type: "transcript.user.delta", text: "Next tab" });
    receive(call("partial", "Next tab"));
    await flush();
    assert.deepEqual(transcripts, ["Preview scroll down.", undefined, undefined]);
  });
});

test("a voice-agent paraphrase retains the user's pointed object and destination", async () => {
  await withVoiceSession(async ({ receive, flush, requests }) => {
    for (const [original, paraphrase] of [
      ["Move this to the right", "Move the selected item to the right"],
      ["Merge those", "Combine the selected items"],
      ["Add that to this document", "Insert the selected content into the document"],
    ]) {
      receive({ type: "input.speech.started" });
      receive({ type: "transcript.user", text: original });
      receive(call(original, paraphrase));
      await flush();
      assert.equal(requests.at(-1), original);
    }
  });
});

test("queued calls stay bound to their own final utterance", async () => {
  await withVoiceSession(async ({ receive, flush, requests }) => {
    receive({ type: "transcript.user", text: "Move this to the left" });
    receive(call("first", "Move the selected item to the left"));
    receive({ type: "input.speech.started" });
    receive({ type: "transcript.user", text: "Add that to the slide" });
    receive(call("second", "Insert the selected item into the slide"));
    await flush();
    assert.deepEqual(requests, ["Move this to the left", "Add that to the slide"]);
  });
});

test("a new utterance and partial transcripts cannot reuse an earlier pointing command", async () => {
  await withVoiceSession(async ({ receive, flush, requests }) => {
    receive({ type: "transcript.user", text: "Merge those" });
    receive({ type: "input.speech.started" });
    receive({ type: "transcript.user.delta", text: "add that" });
    receive(call("new", "What is the weather today?"));
    await flush();
    assert.deepEqual(requests, ["What is the weather today?"]);
    receive({ type: "transcript.user", text: "Move this" });
    receive({ type: "transcript.user", text: "Don't move this" });
    receive(call("negative", "Don't move this"));
    await flush();
    assert.equal(requests.at(-1), "Don't move this");
  });
});
