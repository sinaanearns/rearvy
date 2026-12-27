import assert from "node:assert/strict";
import test from "node:test";
import { addGiphyContext, parseMariaGifReply, readMariaGif } from "./maria-gif";

const giphy = { surface: "maria-chat", giphyGifId: "abc123", giphyGifOnly: true, giphyGifTitle: "  Laughing dog  " };
const textTurn = (text: string) => ({ role: "user", parts: [{ type: "text", text }] });

test("Maria recognizes standalone GIPHY turns from existing Android clients", () => {
  assert.deepEqual(readMariaGif(textTurn("Sent a GIF."), giphy), {
    id: "abc123", inline: false, title: "Laughing dog", standalone: true,
  });
  assert.equal(readMariaGif(textTurn("Sent a GIF."), { ...giphy, surface: "maria" }), null);
  assert.equal(readMariaGif(textTurn("Sent a GIF."), { ...giphy, giphyGifId: "abc/123" }), null);
});

test("a GIPHY caption or quote stays on the normal response path", () => {
  const original = textTurn("What movie is this from?");
  const gif = readMariaGif(original, giphy);
  assert.equal(gif?.standalone, false);
  assert.deepEqual(addGiphyContext(original, gif!.title).parts, [
    ...original.parts,
    { type: "text", text: '[The user sent a GIF. Catalog title: "Laughing dog".]' },
  ]);
  assert.equal(original.parts.length, 1);
});

test("recognizes standalone inline GIFs and keeps captions and normal images on the normal path", () => {
  const gif = { type: "file", mediaType: "image/gif", url: "data:image/gif;base64,AAAA" };
  const surface = { surface: "maria-chat" };
  assert.equal(readMariaGif({ role: "user", parts: [gif] }, surface)?.standalone, true);
  assert.equal(readMariaGif({ role: "user", parts: [...textTurn("Look at this").parts, gif] }, surface)?.standalone, false);
  assert.equal(readMariaGif({ role: "user", parts: [{ ...gif, mediaType: "image/jpeg" }] }, surface), null);
});

test("accepts a quick reaction, a question, or silence and discards malformed model output", () => {
  assert.equal(parseMariaGifReply('{"reply":" 😂 "}'), "😂");
  assert.equal(parseMariaGifReply('{"reply":"Wait, what? 💀"}'), "Wait, what? 💀");
  assert.equal(parseMariaGifReply('```json\n{"reply":"?"}\n```'), "?");
  assert.equal(parseMariaGifReply('{"reply":null}'), null);
  assert.equal(parseMariaGifReply('{"reply":"   "}'), null);
  assert.equal(parseMariaGifReply(JSON.stringify({ reply: "x".repeat(161) })), null);
  assert.equal(parseMariaGifReply("internal error"), null);
});
