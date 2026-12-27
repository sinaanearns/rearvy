import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { aiCompletionService } from "@/lib/ai/model-router";
import { POST } from "./route";

test("routes Glims chat and captions to their supported AI task types", async (t) => {
  const tasks: unknown[] = [];
  t.mock.method(aiCompletionService, "generateText", async (options: Parameters<typeof aiCompletionService.generateText>[0]) => {
    tasks.push(options.task);
    return { text: "A generated response", aiUnavailable: false } as Awaited<ReturnType<typeof aiCompletionService.generateText>>;
  });

  for (const mode of ["chat", "caption"] as const) {
    const response = await POST(new NextRequest("http://localhost/api/glims/ai", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-real-ip": `test-${mode}` },
      body: JSON.stringify({ mode, message: "Help with this post" }),
    }));
    assert.equal(response.status, 200);
    assert.equal((await response.json()).reply, "A generated response");
  }

  assert.deepEqual(tasks, ["chat_assistant", "content_creation"]);
});
