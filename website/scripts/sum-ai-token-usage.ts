/**
 * Run from website. Read-only: adds up recorded AI token usage per provider and
 * model from ai_usage_events. Reads only provider, model and token counters,
 * never prompts or responses.
 *
 *   npx tsx scripts/sum-ai-token-usage.ts
 */
import { loadEnvConfig } from "@next/env";

type Totals = { requests: number; input: number; output: number; total: number };

function num(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

async function main() {
  loadEnvConfig(process.cwd());
  const { adminDb, default: firebaseAdmin } = await import("../src/lib/firebase/admin");
  const snapshot = await adminDb.collection("ai_usage_events").get();
  const byKey = new Map<string, Totals>();
  const overall: Totals = { requests: 0, input: 0, output: 0, total: 0 };
  let oldest = "";
  let newest = "";
  let withoutUsage = 0;

  for (const doc of snapshot.docs) {
    const data = doc.data();
    const usage = (data.usage ?? {}) as Record<string, unknown>;
    const input = num(usage.inputTokens);
    const output = num(usage.outputTokens);
    const total = num(usage.totalTokens) || input + output;
    if (!total) withoutUsage += 1;
    const key = `${String(data.provider_id ?? "unknown")} / ${String(data.provider_model ?? "unknown")}`;
    const row = byKey.get(key) ?? { requests: 0, input: 0, output: 0, total: 0 };
    row.requests += 1; row.input += input; row.output += output; row.total += total;
    byKey.set(key, row);
    overall.requests += 1; overall.input += input; overall.output += output; overall.total += total;
    const created = typeof data.created_at === "string" ? data.created_at : "";
    if (created && (!oldest || created < oldest)) oldest = created;
    if (created && created > newest) newest = created;
  }

  const rows = [...byKey.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .map(([model, totals]) => ({ model, ...totals }));
  console.log(JSON.stringify({
    project: firebaseAdmin.app().options.projectId,
    events: snapshot.size,
    events_without_token_counts: withoutUsage,
    from: oldest,
    to: newest,
    overall,
    by_provider_and_model: rows,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
