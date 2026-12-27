import assert from "node:assert/strict";
import test from "node:test";

import { chatMarkdownFilename, chatToMarkdown } from "./chat-markdown";

test("exports user and assistant text, skipping tool and system messages", () => {
  const markdown = chatToMarkdown("Q3 plan", [
    { role: "system", content: "hidden" },
    { role: "user", content: "Draft a plan", created_at: "2026-10-13T09:30:00Z" },
    {
      role: "assistant",
      parts: [
        { type: "tool-search", state: "output-available" },
        { type: "text", text: "Here is the plan." },
        { type: "file", filename: "plan.pdf" },
      ],
    },
    { role: "tool", content: "raw tool output" },
  ]);

  assert.equal(
    markdown,
    "# Q3 plan\n\n## You · 2026-10-13 09:30 UTC\n\nDraft a plan\n\n## Rearvy\n\nHere is the plan.\n\n_Attachment: plan.pdf_\n",
  );
});

test("falls back to content when parts hold no text, and to a default title", () => {
  const markdown = chatToMarkdown(null, [{ role: "assistant", parts: [{ type: "step-start" }], content: "Hi" }]);
  assert.equal(markdown, "# Chat\n\n## Rearvy\n\nHi\n");
});

test("builds a safe filename", () => {
  assert.equal(chatMarkdownFilename("Q3 plan: v2 / final!"), "q3-plan-v2-final.md");
  assert.equal(chatMarkdownFilename("???"), "chat.md");
});
