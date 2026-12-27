import assert from "node:assert/strict";
import test from "node:test";
import { normalizeIncomingMessagesForModel } from "@/lib/ai/message-parts";
import { prepareInlineGifPreviews } from "./inline-gif-preview";

const GIF_URL = "data:image/gif;base64,R0lGODlhAgACAIEAAP8AAAAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAFAAAACwAAAAAAgACAAAIBgABCAQQEAAh+QQBFAABACwAAAAAAgACAIEAAP8AAAAAAAAAAAAIBgABCAQQEAA7";

test("keeps the stored GIF intact and sends a provider-compatible preview with the caption", async () => {
  const gif = { type: "file", mediaType: "image/gif", url: GIF_URL };
  const user = { role: "user", content: "Here it is", parts: [{ type: "text", text: "Here it is" }, gif] };
  const prior = { role: "user", parts: [gif] };
  const [past, current] = await prepareInlineGifPreviews([prior, user], user);
  assert.deepEqual(past.parts, [{ type: "text", text: "[The user sent a GIF.]" }]);
  const model = normalizeIncomingMessagesForModel([current]) as Array<{ parts: Array<Record<string, unknown>> }>;
  const [caption, note, frame] = model[0].parts;
  assert.equal(caption.text, "<image>\nHere it is");
  assert.match(String(note.text), /first frame/);
  assert.equal(frame.mediaType, "image/jpeg");
  assert.match(String(frame.url), /^\/9j\//);
  assert.equal(user.parts[1], gif);
  assert.equal(gif.url, GIF_URL);
});

test("a malformed GIF produces a text turn without sending invalid image bytes", async () => {
  const user = { role: "user", parts: [{ type: "file", mediaType: "image/gif", url: "data:image/gif;base64,eA==" }] };
  const [message] = await prepareInlineGifPreviews([user], user);
  assert.deepEqual(message.parts, [{ type: "text", text: "[The user sent a GIF.]" }]);
});
