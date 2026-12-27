import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocalAISetupContent } from "./local-ai-setup-dialog";

test("local AI setup links to official downloads and states the connection requirement", () => {
  const html = renderToStaticMarkup(createElement(LocalAISetupContent));
  assert.match(html, /href="https:\/\/ollama\.com\/download"/);
  assert.match(html, /href="https:\/\/ollama\.com\/library\/qwen3\.5:4b"/);
  assert.equal((html.match(/rel="noopener noreferrer"/g) ?? []).length, 2);
  assert.match(html, /Rearvy installation running on your computer/);
  assert.match(html, /Downloading the model alone does not change this chat/);
});
