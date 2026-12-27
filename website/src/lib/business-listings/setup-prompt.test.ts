import assert from "node:assert/strict";
import test from "node:test";

import { BUSINESS_CAPABILITY_VALUES } from "@/lib/capabilities/business-capabilities";
import { parseServiceSetupResult } from "./setup-import";
import { SERVICE_CONTRACT_VERSION, SERVICE_SETUP_FORMAT, SERVICE_SETUP_VERSION } from "./setup-package";
import {
  buildServiceSetupPrompt,
  EXAMPLE_API_KEY_PLACEHOLDER,
  EXAMPLE_SIGNING_SECRET_PLACEHOLDER,
} from "./setup-prompt";

const prompt = buildServiceSetupPrompt({ dashboardUrl: "https://rearvy.com/business/dashboard" });

test("the prompt names the package format and the wire contract version", () => {
  assert.match(prompt, new RegExp(`${SERVICE_SETUP_FORMAT} ${SERVICE_SETUP_VERSION.replace(".", "\\.")}`));
  assert.ok(prompt.includes(SERVICE_CONTRACT_VERSION));
});

test("the prompt tells the coding AI to inspect, ask, implement, test, and never invent prices", () => {
  for (const heading of [
    "## 1. Inspect before changing anything",
    "## 2. Ask the owner about every missing business decision",
    "## 3. Implement one Rearvy endpoint",
    "## 4. Test it",
    "## 5. Deploy",
    "## 6. Return the setup package",
  ]) {
    assert.ok(prompt.includes(heading), `missing section: ${heading}`);
  }
  assert.match(prompt, /Never invent a price/);
  assert.match(prompt, /Never call something free because you could not find its price/);
});

test("the prompt documents the signature exactly as the runtime computes it", () => {
  assert.ok(prompt.includes('"sha256=" + hex(HMAC-SHA256(signingSecret, timestamp + "." + rawBody))'));
  assert.ok(prompt.includes("X-Rearvy-Timestamp"));
  assert.ok(prompt.includes("300 seconds"));
});

test("the prompt covers every operation, idempotent charging, quotes, and distinct errors", () => {
  for (const operation of ["health", "preflight", "invoke", "status", "link_start", "link_status"]) {
    assert.ok(prompt.includes(`**${operation}**`), `operation not documented: ${operation}`);
  }
  assert.match(prompt, /Charge exactly once/);
  assert.match(prompt, /max_cost/);
  for (const status of ["401", "402", "409", "422", "429", "503"]) {
    assert.ok(prompt.includes(status), `status not documented: ${status}`);
  }
  assert.match(prompt, /never converts your credits into Rearvy credits/);
  assert.match(prompt, /never links an account or grants paid access by itself/);
});

test("the prompt asks for real upstream limits and production eligibility", () => {
  assert.match(prompt, /NVIDIA/);
  assert.match(prompt, /prototyping, research, development, and testing only/);
  assert.match(prompt, /whether your current access may serve real end users/);
});

test("the prompt lists every business capability the importer accepts", () => {
  for (const capability of BUSINESS_CAPABILITY_VALUES) {
    assert.ok(prompt.includes(capability), `capability missing from prompt: ${capability}`);
  }
});

test("the prompt carries no secret and tells the owner where to paste the result", () => {
  assert.ok(prompt.includes("https://rearvy.com/business/dashboard"));
  assert.ok(prompt.includes(EXAMPLE_API_KEY_PLACEHOLDER));
  assert.ok(prompt.includes(EXAMPLE_SIGNING_SECRET_PLACEHOLDER));
});

test("a reply that echoes the example unchanged is refused on import", () => {
  const exampleBlock = prompt.slice(prompt.lastIndexOf("```json"));
  const result = parseServiceSetupResult(exampleBlock);
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.errors.some((line) => /placeholder/.test(line)));
});
