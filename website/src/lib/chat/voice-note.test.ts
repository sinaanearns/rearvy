import assert from "node:assert/strict";
import test from "node:test";
import { requestsVoiceNote, voiceNoteSpeech } from "./voice-note";

test("plain-language voice note requests do not mistake discussions or forwarding for playback", () => {
  for (const request of ["Send me a short voice note about rain.", "Could you reply with a voice message?", "Explain rainbows in a voice note."]) {
    assert.equal(requestsVoiceNote(request), true, request);
  }
  for (const request of ["What is in a voice note?", "Send Jordan a voice note", "How do I send a voice note?", "Transcribe this voice note"]) {
    assert.equal(requestsVoiceNote(request), false, request);
  }
});

test("voice note playback speaks a bounded, readable version of the transcript", () => {
  assert.equal(voiceNoteSpeech("**Hello** [reader](https://example.com)!\n```js\ncode\n```\nhttps://example.com"), "Hello reader!");
  assert.equal(voiceNoteSpeech(" https://example.com "), "");
  const long = voiceNoteSpeech("good morning ".repeat(140));
  assert.ok(long.length <= 1200);
  assert.match(long, /(?:good|morning)$/);
});

test("recordings preserve the original audio for playback and send only the transcript to the text model", async () => {
  const {recordedVoiceUrl} = await import("@/lib/chat/voice-note");
  const {buildStoredUserMessageParts, normalizeIncomingMessagesForModel} = await import("@/lib/ai/message-parts");
  const file = {type:"file", filename:"Rearvy-voice-note", mediaType:"audio/webm", url:"data:audio/webm;base64,GkXfow=="};
  const text = {type:"text", text:"Explain compasses."};
  const message = {role:"user", parts:[text,file]};
  assert.equal(recordedVoiceUrl(buildStoredUserMessageParts(message)), file.url);
  assert.deepEqual((normalizeIncomingMessagesForModel([message])[0] as typeof message).parts, [text]);
  for (const parts of [[file,file],[{...file, url:"https://example.org/clip"}],[{...file, url:"data:audio/webm;base64,A"}]]) {
    assert.equal(recordedVoiceUrl(parts), undefined);
  }
});
