import assert from "node:assert/strict";
import test from "node:test";

import { MAX_PROMPT_ENHANCEMENT_INPUT_CHARS } from "@/lib/ai/prompt-enhancement";
import {
  DICTATION_ENHANCEMENT_ENDPOINT,
  enhanceDictatedPrompt,
  getDictationEnhancementFallbackMessage,
} from "./dictation-enhancement";

const getIdToken = async () => "id-token";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("sends the transcript to the enhancement route and returns the enhanced prompt", async () => {
  const requests: Array<{ url: string; init: RequestInit | undefined }> = [];
  const result = await enhanceDictatedPrompt("  um can you write me a short launch email  ", {
    getIdToken,
    fetcher: async (url, init) => {
      requests.push({ url: String(url), init });
      return jsonResponse({ text: " Write a short launch email. ", enhanced: true });
    },
  });

  assert.deepEqual(result, { text: "Write a short launch email.", enhanced: true });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, DICTATION_ENHANCEMENT_ENDPOINT);
  assert.equal(requests[0].init?.method, "POST");
  assert.deepEqual(requests[0].init?.headers, {
    Authorization: "Bearer id-token",
    "Content-Type": "application/json",
  });
  assert.equal(requests[0].init?.body, JSON.stringify({ text: "um can you write me a short launch email" }));
});

test("pastes the original words when the AI provider is unavailable", async () => {
  const result = await enhanceDictatedPrompt("draft the quarterly update", {
    getIdToken,
    fetcher: async () => jsonResponse({ text: "draft the quarterly update", enhanced: false, aiUnavailable: true }),
  });

  assert.deepEqual(result, { text: "draft the quarterly update", enhanced: false, reason: "unavailable" });
});

test("pastes the original words when the route fails or returns malformed data", async () => {
  for (const response of [
    jsonResponse({ error: "Prompt enhancement returned no text." }, 502),
    jsonResponse({ text: "   ", enhanced: true }),
    new Response("<html>Bad gateway</html>", { status: 200 }),
  ]) {
    const result = await enhanceDictatedPrompt("check the invoices", {
      getIdToken,
      fetcher: async () => response,
    });
    assert.deepEqual(result, { text: "check the invoices", enhanced: false, reason: "unavailable" });
  }

  const networkFailure = await enhanceDictatedPrompt("check the invoices", {
    getIdToken,
    fetcher: async () => {
      throw new TypeError("Failed to fetch");
    },
  });
  assert.deepEqual(networkFailure, { text: "check the invoices", enhanced: false, reason: "unavailable" });
});

test("reports rate limits and expired sign-in without losing the transcript", async () => {
  const rateLimited = await enhanceDictatedPrompt("plan the sprint", {
    getIdToken,
    fetcher: async () => jsonResponse({ error: "Too many requests." }, 429),
  });
  assert.deepEqual(rateLimited, { text: "plan the sprint", enhanced: false, reason: "rate_limited" });

  const unauthorized = await enhanceDictatedPrompt("plan the sprint", {
    getIdToken,
    fetcher: async () => jsonResponse({ error: "Unauthorized" }, 401),
  });
  assert.deepEqual(unauthorized, { text: "plan the sprint", enhanced: false, reason: "auth_required" });

  let fetched = false;
  const signedOut = await enhanceDictatedPrompt("plan the sprint", {
    getIdToken: async () => null,
    fetcher: async () => {
      fetched = true;
      return jsonResponse({});
    },
  });
  assert.deepEqual(signedOut, { text: "plan the sprint", enhanced: false, reason: "auth_required" });
  assert.equal(fetched, false);
});

test("stops waiting for enhancement after the timeout", async () => {
  const result = await enhanceDictatedPrompt("summarize my inbox", {
    getIdToken,
    timeoutMs: 5,
    fetcher: (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }),
  });

  assert.deepEqual(result, { text: "summarize my inbox", enhanced: false, reason: "timeout" });
});

test("skips enhancement for dictation longer than the route accepts", async () => {
  const longText = "a".repeat(MAX_PROMPT_ENHANCEMENT_INPUT_CHARS + 1);
  let fetched = false;
  const result = await enhanceDictatedPrompt(longText, {
    getIdToken,
    fetcher: async () => {
      fetched = true;
      return jsonResponse({});
    },
  });

  assert.deepEqual(result, { text: longText, enhanced: false, reason: "too_long" });
  assert.equal(fetched, false);
});

test("every fallback reason has a message that says the words were pasted", () => {
  for (const reason of ["auth_required", "rate_limited", "timeout", "too_long", "unavailable"] as const) {
    assert.match(getDictationEnhancementFallbackMessage(reason), /^Pasted as spoken\./);
  }
});
