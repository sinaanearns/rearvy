import test from "node:test";
import assert from "node:assert/strict";
import { hostedDocumentPrompt, needsCameraFrame, readAttachmentText } from "./chat-perception";

test("camera only responds to direct visual questions", () => {
  for (const text of ["What am I holding?", "Maria, what color is my shirt?", "Use my webcam to read this label"]) {
    assert.equal(needsCameraFrame(text), true, text);
  }
  for (const text of ["What is on my screen?", "Do not use my camera", "Write a story about what am I holding", "How do I use my webcam?", "Explain this PDF"]) {
    assert.equal(needsCameraFrame(text), false, text);
  }
});

test("automatic OCR selects scans, skips unrelated attachments and survives unreadable files", async () => {
  const pdf = new File(["pdf"], "scan.pdf", { type: "application/pdf" });
  const photo = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
  const doc = new File(["file"], "notes.txt", { type: "text/plain" });
  const read = async (data: Uint8Array) => new TextDecoder().decode(data);
  assert.equal(await readAttachmentText([photo, doc, pdf], "Which looks nicest?", read), "Attachment 3\npdf");
  assert.equal(await readAttachmentText([photo], "What does this say?", read), "Attachment 1\nphoto");
  await assert.rejects(readAttachmentText([pdf], "", async () => { throw Error(); }), /couldn’t read/);
  await assert.rejects(readAttachmentText([pdf], "", async () => "a".repeat(12001)), /limit/);
  assert.equal(await readAttachmentText([photo], "", async () => { throw Error(); }), "");
  assert.equal(await readAttachmentText([pdf], "", read, AbortSignal.abort()), "");
  assert.equal(await readAttachmentText([pdf], ""), "");
});

test("hosted PDF prompts preserve text and stay within the chat budget", () => {
  assert.match(hostedDocumentPrompt("", "INVOICE 4521"), /Read the attached document[\s\S]*INVOICE 4521$/);
  assert.throws(() => hostedDocumentPrompt("Read this", "x".repeat(12000)), /shorter/);
});
