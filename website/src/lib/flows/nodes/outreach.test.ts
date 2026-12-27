import assert from "node:assert/strict";
import test from "node:test";

import { buildDefinition, manual, runDefinition } from "../test-support";
import { outreachNode, resetDailySendsForTests } from "./outreach";

/**
 * The outreach node's Resend call goes through global fetch. Tests stub it so
 * nothing leaves the machine and requests can be inspected per call.
 */
type SentEmail = { from: string; to: string[]; subject: string; text: string };

function stubFetch(status = 200, body: unknown = { id: "re_test" }) {
  const sent: SentEmail[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (_url: unknown, init?: { body?: string }) => {
    sent.push(JSON.parse(init?.body ?? "{}") as SentEmail);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return {
    sent,
    restore: () => {
      globalThis.fetch = original;
    },
  };
}

const outboundConfig: Record<string, string> = {
  OUTREACH_RESEND_API_KEY: "re_test_key",
  OUTREACH_FROM: "Rearvy Outreach <out@outreach.example.com>",
  OUTREACH_REPLY_TO: "founder@example.com",
  OUTREACH_UNSUBSCRIBE_URL: "https://rearvy.example.com/api/outreach/unsubscribe",
  OUTREACH_DAILY_CAP: "30",
};

function withEnv(env: Record<string, string>, fn: () => void | Promise<void>) {
  const saved: Record<string, string | undefined> = {};
  for (const key of Object.keys(env)) saved[key] = process.env[key];
  Object.assign(process.env, env);
  return Promise.resolve(fn()).finally(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

/** A valid pipeline into the send node, exactly as a flow must wire it. */
function gatedFlow(parameters: Record<string, unknown> = {}) {
  return buildDefinition(
    [
      manual("Start"),
      { name: "Approve", type: "core.approval", parameters: { message: "Send the pilot offer?" } },
      { name: "Send", type: "app.outreach", parameters: { to: "{{ $json.email }}", subject: "Hello {{ $json.company }}", text: "A researched note for you.", campaignTag: "pilots", ...parameters } },
    ],
    [{ from: "Start", to: "Approve" }, { from: "Approve", to: "Send", output: "approved" }]
  );
}

const prospect = (email: string, company: string) => ({ json: { email, company } });

test("outreach: real send goes through Resend with the opt-out footer and reply-to", async () => {
  resetDailySendsForTests();
  const stub = stubFetch();
  try {
    await withEnv(outboundConfig, async () => {
      const result = await runDefinition(gatedFlow(), {
        items: [prospect("ada@agency.example", "Ada Studio")],
        resumes: { Approve: { kind: "approval", decision: "approved", note: null, decidedAt: "2026-10-02T10:05:00.000Z", expectedDigest: null } },
      });
      assert.equal(result.status, "success", result.error?.message);
      assert.equal(stub.sent.length, 1);
      assert.equal(stub.sent[0].to[0], "ada@agency.example");
      assert.match(stub.sent[0].from, /out@outreach\.example\.com/);
      assert.match(stub.sent[0].text, /Reply "no thanks" or click here to opt out permanently/);
      assert.equal(stub.sent[0].text.includes("A researched note for you."), true, "the owner's body survives the footer");
      assert.equal(result.resultItems[0].json.outreach, "sent");
    });
  } finally {
    stub.restore();
  }
});

test("outreach: suppressed addresses are checked but never sent", async () => {
  const stub = stubFetch();
  try {
    await withEnv(outboundConfig, async () => {
      const result = await runDefinition(gatedFlow(), {
        items: [prospect("opted@out.example", "Opted Co"), prospect("fresh@new.example", "Fresh Co")],
        fake: { suppressedEmails: ["opted@out.example"] },
        resumes: { Approve: { kind: "approval", decision: "approved", note: null, decidedAt: "2026-10-02T10:05:00.000Z", expectedDigest: null } },
      });
      assert.equal(result.status, "success", result.error?.message);
      assert.equal(stub.sent.length, 1, "only the non-suppressed address is sent");
      assert.equal(stub.sent[0].to[0], "fresh@new.example");
      const outcomes = result.resultItems.map((i) => i.json.outreach);
      assert.deepEqual(outcomes.sort(), ["sent", "suppressed"]);
    });
  } finally {
    stub.restore();
  }
});

test("outreach: the daily ceiling blocks sends past the configured cap", async () => {
  resetDailySendsForTests();
  const stub = stubFetch();
  try {
    await withEnv({ ...outboundConfig, OUTREACH_DAILY_CAP: "2" }, async () => {
      const items = [prospect("a@x.example", "A"), prospect("b@x.example", "B"), prospect("c@x.example", "C")];
      const result = await runDefinition(gatedFlow(), {
        items,
        resumes: { Approve: { kind: "approval", decision: "approved", note: null, decidedAt: "2026-10-02T10:05:00.000Z", expectedDigest: null } },
      });
      assert.equal(result.status, "success");
      assert.equal(stub.sent.length, 2, "only the cap is sent");
      const notes = result.resultItems.map((i) => i.json.outreach);
      assert.equal(notes.filter((v) => v === "sent").length, 2);
      assert.equal(notes.filter((v) => v === "blocked_daily_cap").length, 1);
    });
  } finally {
    stub.restore();
  }
});

test("outreach: a test run describes sends and performs none", async () => {
  const stub = stubFetch();
  try {
    await withEnv(outboundConfig, async () => {
      const result = await runDefinition(gatedFlow(), { items: [prospect("ada@agency.example", "Ada Studio")], dryRun: true });
      assert.equal(result.status, "success");
      assert.equal(stub.sent.length, 0, "nothing goes out in a test run");
      assert.match(String(result.resultItems[0].json.outreach), /simulated/);
    });
  } finally {
    stub.restore();
  }
});

test("outreach: refuses to run when the deployment has no outreach sender", async () => {
  const stub = stubFetch();
  try {
    await withEnv({ OUTREACH_RESEND_API_KEY: "", OUTREACH_FROM: "" }, async () => {
      const result = await runDefinition(gatedFlow(), {
        items: [prospect("ada@agency.example", "Ada Studio")],
        resumes: { Approve: { kind: "approval", decision: "approved", note: null, decidedAt: "2026-10-02T10:05:00.000Z", expectedDigest: null } },
      });
      assert.equal(result.status, "failed");
      assert.match(result.error?.message ?? "", /OUTREACH_RESEND_API_KEY/);
      assert.equal(stub.sent.length, 0);
    });
  } finally {
    stub.restore();
  }
});

test("outreach: an invalid recipient fails save-time validation and the run", async () => {
  await withEnv(outboundConfig, async () => {
    const issues = outreachNode.validate?.({ to: "not-an-email", subject: "x", text: "y" }) ?? [];
    assert.ok(issues.length >= 1, "a bare name is refused at save time");
    assert.deepEqual(outreachNode.validate?.({ to: "ada@agency.example", subject: "x", text: "y" }), [], "a real address passes");

    const stub = stubFetch();
    try {
      const def = gatedFlow();
      const result = await runDefinition(def, {
        items: [{ json: { email: "nope" } }],
        resumes: { Approve: { kind: "approval", decision: "approved", note: null, decidedAt: "2026-10-02T10:05:00.000Z", expectedDigest: null } },
      });
      assert.equal(result.status, "failed");
      assert.match(result.error?.message ?? "", /not a valid recipient/);
      assert.equal(stub.sent.length, 0);
    } finally {
      stub.restore();
    }
  });
});

test("outreach: the node classifies as publish", () => {
  assert.equal(outreachNode.risk?.(outreachNode.examples?.[0]?.parameters ?? {}, { classifyTool: () => null }), "publish");
});
