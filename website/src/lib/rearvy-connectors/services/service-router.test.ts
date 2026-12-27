import assert from "node:assert/strict";
import test, { describe } from "node:test";

import type { ServiceToolPricing } from "@/lib/business-listings/setup-package";
import type { VerifiedPreflight } from "./service-contract";
import {
  argumentsFitSchema,
  findSafeFreeFallback,
  inferFeatureRequirements,
  inferInputFormat,
  inferServiceTaskRequirements,
  inferWorkload,
  routeServiceTools,
  type ServiceRouteCandidate,
  type ServiceTaskRequirements,
} from "./service-router";

const NOW = Date.parse("2026-09-25T10:00:00Z");
const PDF = "application/pdf";

const INPUT_SCHEMA = {
  type: "object",
  properties: { documentUrl: { type: "string" }, length: { type: "string", enum: ["short", "detailed"] } },
  required: ["documentUrl"],
  additionalProperties: false,
};

function row(overrides: Partial<ServiceToolPricing> = {}): ServiceToolPricing {
  return {
    toolId: "summarize",
    planId: "free",
    access: "free",
    cost: { type: "none" },
    allowance: null,
    rateLimit: null,
    features: { included: [], paid: [] },
    restrictions: [],
    ...overrides,
  };
}

function preflight(overrides: Partial<VerifiedPreflight> = {}): VerifiedPreflight {
  return {
    available: true,
    unavailableReason: null,
    planId: "free",
    planName: "Free",
    access: "free",
    chargeable: false,
    estimate: null,
    quote: null,
    allowance: { remaining: 7, limit: 10, unit: "summaries", resets_at: "2026-09-26T00:00:00Z" },
    credits: null,
    estimatedWaitSeconds: null,
    retryAfterSeconds: null,
    declaredRow: row(),
    ...overrides,
  };
}

function creditsPreflight(overrides: Partial<VerifiedPreflight> = {}): VerifiedPreflight {
  return preflight({
    planId: "pro",
    planName: "Pro",
    access: "credits",
    chargeable: true,
    allowance: null,
    credits: { balance: 400, unit: "credits" },
    estimate: { credits: 3 },
    quote: { id: "q_1", expiresAt: new Date(NOW + 600_000).toISOString(), maxCost: { credits: 4 } },
    declaredRow: row({ planId: "pro", access: "credits", cost: { type: "fixed", credits: 3 } }),
    ...overrides,
  });
}

function candidate(
  listingId: string,
  name: string,
  overrides: Partial<ServiceRouteCandidate> & { preflight?: VerifiedPreflight | null } = {}
): ServiceRouteCandidate {
  const { preflight: live = preflight(), ...rest } = overrides;
  return {
    listingId,
    serviceName: name,
    logoUrl: `https://${listingId}.example/logo.png`,
    tool: {
      id: "summarize",
      name: "Summarize",
      description: "Summarises documents into key points.",
      risk: "read",
      capabilities: ["documents"],
      inputSchema: INPUT_SCHEMA,
      outputSchema: { type: "object" },
      inputFormats: [PDF],
      outputFormats: ["text/markdown"],
      execution: { mode: "sync", typicalSeconds: 10 },
      upstreamProviderIds: [],
    },
    modelToolName: `ext_${listingId}_summarize`,
    definition: {
      plans: [
        { id: "free", name: "Free", type: "free", price: { status: "free" }, upgradeUrl: null, credits: null },
        {
          id: "pro",
          name: "Pro",
          type: "paid",
          price: { status: "known", amount: 12, currency: "USD", period: "month" },
          upgradeUrl: `https://${listingId}.example/pricing`,
          credits: null,
        },
      ],
      toolPricing: [row(), row({ planId: "pro", access: "included" })],
    },
    enabled: true,
    preferred: false,
    health: "ok",
    cooldownUntil: null,
    live: live ? { ok: true, preflight: live } : null,
    stats: null,
    ...rest,
  };
}

function requirements(overrides: Partial<ServiceTaskRequirements> = {}): ServiceTaskRequirements {
  return { capability: "documents", inputFormat: PDF, features: [], workload: null, ...overrides };
}

describe("selection", () => {
  test("an eligible free option is selected over a charged one, with a verified reason", () => {
    const decision = routeServiceTools(
      [candidate("appb", "App B", { preflight: creditsPreflight() }), candidate("appa", "App A")],
      requirements(),
      NOW
    );
    assert.equal(decision.selected?.candidate.serviceName, "App A");
    assert.equal(
      decision.selected?.explanation,
      "Selected because it supports this PDF and it has free capacity available (7 of 10 summaries left)."
    );
    assert.equal(decision.chargeable[0]?.candidate.serviceName, "App B");
    assert.equal(decision.suggestions.length, 0, "a paid option with no specific benefit is not suggested");
  });

  test("an option included in the user's paid plan counts as free to run", () => {
    const decision = routeServiceTools(
      [
        candidate("appa", "App A", {
          preflight: preflight({
            planId: "pro",
            planName: "Pro",
            access: "included",
            allowance: null,
            declaredRow: row({ planId: "pro", access: "included" }),
          }),
        }),
      ],
      requirements(),
      NOW
    );
    assert.match(decision.selected?.explanation ?? "", /included in your Pro plan/);
  });

  test("tools for other capabilities, inputs, or without permission never run", () => {
    const video = candidate("vid", "Video Co");
    video.tool = { ...video.tool, capabilities: ["video_editing"] };
    const images = candidate("img", "Image Co");
    images.tool = { ...images.tool, inputFormats: ["image/*"] };
    const disabled = candidate("off", "Off Co", { enabled: false, modelToolName: null });

    const decision = routeServiceTools([video, images, disabled], requirements(), NOW);
    assert.equal(decision.selected, null);
    assert.deepEqual(
      decision.excluded.map((entry) => [entry.candidate.listingId, entry.reason]),
      [["img", "input_not_supported"]]
    );
  });

  test("unhealthy, cooling-down, and unverified services are excluded with reasons", () => {
    const decision = routeServiceTools(
      [
        candidate("a", "Revoked", { health: "auth_failed" }),
        candidate("b", "Busy", { cooldownUntil: NOW + 45_000 }),
        candidate("c", "Silent", { live: { ok: false, reason: "timed out" } }),
      ],
      requirements(),
      NOW
    );
    assert.equal(decision.selected, null);
    const reasons = Object.fromEntries(decision.excluded.map((entry) => [entry.candidate.listingId, entry]));
    assert.equal(reasons.a.reason, "unhealthy");
    assert.equal(reasons.b.reason, "cooling_down");
    assert.equal(reasons.b.resetsAt, new Date(NOW + 45_000).toISOString());
    assert.equal(reasons.c.reason, "availability_unverified");
  });

  test("the user's preference outranks an otherwise equal option", () => {
    const decision = routeServiceTools(
      [candidate("appa", "App A"), candidate("appz", "App Z", { preferred: true })],
      requirements(),
      NOW
    );
    assert.equal(decision.selected?.candidate.listingId, "appz");
    assert.match(decision.selected?.explanation ?? "", /you prefer it/);
    assert.equal(decision.alternatives[0]?.candidate.listingId, "appa");
  });

  test("a demonstrated track record orders free options and is named only when it decided", () => {
    const decision = routeServiceTools(
      [
        candidate("appa", "App A", { stats: { succeeded: 10, failed: 10 } }),
        candidate("appb", "App B", { stats: { succeeded: 19, failed: 1 } }),
      ],
      requirements(),
      NOW
    );
    assert.equal(decision.selected?.candidate.listingId, "appb");
    assert.ok(decision.selected?.reasons.includes("better_track_record"));
  });

  test("provider names carry no weight: swapping them changes nothing", () => {
    const first = routeServiceTools(
      [candidate("appa", "Grok"), candidate("appb", "NVIDIA", { preferred: true })],
      requirements(),
      NOW
    );
    const swapped = routeServiceTools(
      [candidate("appa", "NVIDIA"), candidate("appb", "Grok", { preferred: true })],
      requirements(),
      NOW
    );
    assert.equal(first.selected?.candidate.listingId, swapped.selected?.candidate.listingId);
  });

  test("the result does not depend on candidate order", () => {
    const list = [candidate("appc", "App C"), candidate("appa", "App A"), candidate("appb", "App B")];
    const forward = routeServiceTools(list, requirements(), NOW);
    const reversed = routeServiceTools([...list].reverse(), requirements(), NOW);
    assert.equal(forward.selected?.candidate.listingId, reversed.selected?.candidate.listingId);
    assert.deepEqual(
      forward.alternatives.map((entry) => entry.candidate.listingId),
      reversed.alternatives.map((entry) => entry.candidate.listingId)
    );
  });
});

describe("exhausted free capacity", () => {
  const exhausted = () =>
    candidate("appa", "App A", {
      preflight: preflight({
        available: false,
        unavailableReason: "allowance_exhausted",
        allowance: { remaining: 0, limit: 10, unit: "summaries", resets_at: "2026-09-26T00:00:00Z" },
      }),
    });

  test("shows the reset time and falls to another enabled free option", () => {
    const decision = routeServiceTools([exhausted(), candidate("appc", "App C")], requirements(), NOW);
    assert.equal(decision.selected?.candidate.listingId, "appc");
    const excluded = decision.excluded.find((entry) => entry.candidate.listingId === "appa");
    assert.equal(excluded?.reason, "allowance_exhausted");
    assert.equal(excluded?.resetsAt, "2026-09-26T00:00:00.000Z");
    assert.equal(excluded?.explanation, "Free limit reached.");
  });

  test("with no free option left, charged options are offered with a verified quote, never selected", () => {
    const decision = routeServiceTools(
      [exhausted(), candidate("appb", "App B", { preflight: creditsPreflight() })],
      requirements(),
      NOW
    );
    assert.equal(decision.selected, null);
    const offer = decision.suggestions.find((entry) => entry.candidate.listingId === "appb");
    assert.equal(offer?.benefit, "higher_limits");
    assert.deepEqual(offer?.cost.kind === "quote" && offer.cost.maxCost, { credits: 4 });
    assert.match(offer?.explanation ?? "", /supports more requests/);
  });

  test("offers the exhausted service's own upgrade from its reviewed plan", () => {
    const decision = routeServiceTools([exhausted()], requirements(), NOW);
    const upgrade = decision.suggestions.find((entry) => entry.cost.kind === "plan");
    assert.equal(upgrade?.cost.kind === "plan" && upgrade.cost.planName, "Pro");
    assert.equal(upgrade?.cost.kind === "plan" && upgrade.cost.upgradeUrl, "https://appa.example/pricing");
  });

  test("suggests enabling a free service when nothing free is usable", () => {
    const decision = routeServiceTools(
      [exhausted(), candidate("appd", "App D", { enabled: false, modelToolName: null, live: null })],
      requirements(),
      NOW
    );
    const enable = decision.suggestions.find((entry) => entry.candidate.listingId === "appd");
    assert.equal(enable?.requiresEnable, true);
    assert.equal(enable?.benefit, "free_alternative");
  });

  test("never makes more than two suggestions", () => {
    const decision = routeServiceTools(
      [
        exhausted(),
        candidate("appb", "App B", { preflight: creditsPreflight() }),
        candidate("appe", "App E", { preflight: creditsPreflight() }),
        candidate("appd", "App D", { enabled: false, modelToolName: null, live: null }),
      ],
      requirements(),
      NOW
    );
    assert.equal(decision.suggestions.length, 2);
  });
});

describe("paid suggestions need a specific benefit", () => {
  test("a larger workload than the free allowance covers", () => {
    const decision = routeServiceTools(
      [candidate("appa", "App A"), candidate("appb", "App B", { preflight: creditsPreflight() })],
      requirements({ workload: 30 }),
      NOW
    );
    assert.equal(decision.selected?.candidate.listingId, "appa");
    assert.equal(decision.suggestions[0]?.benefit, "higher_limits");
    assert.match(decision.suggestions[0]?.explanation ?? "", /your free option has 7 left/);
  });

  test("a feature the free plan lacks", () => {
    const watermarked = candidate("appa", "App A", {
      preflight: preflight({
        declaredRow: row({ restrictions: [{ kind: "watermark", value: true }] }),
      }),
    });
    const clean = candidate("appb", "App B", { preflight: creditsPreflight() });
    const decision = routeServiceTools(
      [watermarked, clean],
      requirements({ features: [{ kind: "no_watermark" }] }),
      NOW
    );
    assert.equal(decision.selected, null);
    assert.equal(decision.excluded[0]?.reason, "feature_missing");
    assert.equal(decision.suggestions[0]?.benefit, "required_feature");
    assert.match(decision.suggestions[0]?.explanation ?? "", /output without a watermark/);
  });

  test("a clearly better demonstrated success rate", () => {
    const decision = routeServiceTools(
      [
        candidate("appa", "App A", { stats: { succeeded: 12, failed: 8 } }),
        candidate("appb", "App B", { preflight: creditsPreflight(), stats: { succeeded: 38, failed: 2 } }),
      ],
      requirements(),
      NOW
    );
    assert.equal(decision.selected?.candidate.listingId, "appa");
    assert.equal(decision.suggestions[0]?.benefit, "better_track_record");
  });

  test("a charged option without a verifiable quote is never suggested", () => {
    const unquoted = candidate("appb", "App B", { preflight: creditsPreflight({ quote: null }) });
    const decision = routeServiceTools([unquoted], requirements(), NOW);
    assert.equal(decision.suggestions.length, 0);
  });
});

describe("safe automatic switching", () => {
  const decisionWith = (...list: ServiceRouteCandidate[]) => routeServiceTools(list, requirements(), NOW);

  test("switches between read-only free tools when the first provably did not run", () => {
    const failed = candidate("appa", "App A");
    const decision = decisionWith(failed, candidate("appc", "App C"));
    const fallback = findSafeFreeFallback({
      decision,
      failed: { listingId: "appa", tool: failed.tool },
      args: { documentUrl: "https://files.example/a.pdf" },
      failureExecuted: "no",
    });
    assert.equal(fallback?.candidate.listingId, "appc");
  });

  test("never switches after an uncertain attempt or away from a tool that changes data", () => {
    const failed = candidate("appa", "App A");
    const decision = decisionWith(failed, candidate("appc", "App C"));
    assert.equal(
      findSafeFreeFallback({
        decision,
        failed: { listingId: "appa", tool: failed.tool },
        args: { documentUrl: "https://files.example/a.pdf" },
        failureExecuted: "unknown",
      }),
      null
    );
    assert.equal(
      findSafeFreeFallback({
        decision,
        failed: { listingId: "appa", tool: { ...failed.tool, risk: "write" } },
        args: { documentUrl: "https://files.example/a.pdf" },
        failureExecuted: "no",
      }),
      null
    );
  });

  test("never sends a tool arguments its schema does not accept", () => {
    const failed = candidate("appa", "App A");
    const strict = candidate("appc", "App C");
    strict.tool = {
      ...strict.tool,
      inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
    };
    assert.equal(
      findSafeFreeFallback({
        decision: decisionWith(failed, strict),
        failed: { listingId: "appa", tool: failed.tool },
        args: { documentUrl: "https://files.example/a.pdf" },
        failureExecuted: "no",
      }),
      null
    );
  });

  test("argument checks respect required fields, extras, types, and enums", () => {
    assert.equal(argumentsFitSchema({ documentUrl: "x" }, INPUT_SCHEMA), true);
    assert.equal(argumentsFitSchema({}, INPUT_SCHEMA), false);
    assert.equal(argumentsFitSchema({ documentUrl: "x", extra: 1 }, INPUT_SCHEMA), false);
    assert.equal(argumentsFitSchema({ documentUrl: 5 }, INPUT_SCHEMA), false);
    assert.equal(argumentsFitSchema({ documentUrl: "x", length: "medium" }, INPUT_SCHEMA), false);
    assert.equal(argumentsFitSchema({ documentUrl: "x" }, { type: "string" }), false);
  });
});

describe("task requirements", () => {
  test("reads the input format from a file URL before the task text", () => {
    assert.equal(inferInputFormat("summarize this", { documentUrl: "https://x.example/report.PDF?dl=1" }), PDF);
    assert.equal(inferInputFormat("summarize this word document"), "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    assert.equal(inferInputFormat("summarize this"), null);
  });

  test("reads watermark, resolution, duration, and page needs", () => {
    assert.deepEqual(inferFeatureRequirements("Export a 20-minute video in 4K without a watermark"), [
      { kind: "no_watermark" },
      { kind: "min_resolution", value: "2160p" },
      { kind: "min_duration_seconds", value: 1_200 },
    ]);
    assert.deepEqual(inferFeatureRequirements("Summarize this 120-page contract"), [
      { kind: "min_pages", value: 120 },
    ]);
    assert.deepEqual(inferFeatureRequirements("I spent 20 minutes on this"), []);
  });

  test("reads explicit workloads only", () => {
    assert.equal(inferWorkload("Summarize these 30 documents"), 30);
    assert.equal(inferWorkload("Summarize 12 quarterly reports"), 12);
    assert.equal(inferWorkload("Summarize this document"), null);
  });

  test("assembles requirements for one capability", () => {
    const value = inferServiceTaskRequirements("documents", "Summarize these 3 PDFs", null);
    assert.equal(value.capability, "documents");
    assert.equal(value.inputFormat, PDF);
  });
});
