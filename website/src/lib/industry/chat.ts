import { adminDb } from "../firebase/admin";
import { need, type Reply } from "../manpower/domain";
import {
  audit,
  digest,
  resultRef,
  saveResult,
  validate,
  type Actor,
} from "../manpower/store";
import { commercial } from "./ledger";
import { paper, market } from "./financial";
import { estate } from "./estate";

export type Report = Reply & { review?: boolean; version?: number | string };

// Reuse Chat's private receipt, export and single-use review protocol. Only the
// opaque ID goes to chat history. Domain records stay in their own collections.
export async function runIndustry(
  a: Actor,
  id: string,
  prompt: string,
  prior?: string,
) {
  const [prefix, ...parts] = prompt.trim().split(/\s+/);
  const q = parts.join(" "),
    kind = prefix.slice(1).toLowerCase();
  need(prompt.length <= 800, "Use a shorter workspace request.");
  const execute = async (
    tx?: FirebaseFirestore.Transaction,
  ): Promise<Report> => {
    if (kind === "checkapps" || kind === "broker") {
      const { checkApps, brokerReport } = await import("./connections");
      return kind === "broker" ? brokerReport(a.uid, q) : checkApps(a.uid);
    }
    if (kind === "industries")
      return {
        text: [
          "Choose a workflow in this chat. Send a command for examples.",
          "/manpower — staffing, placements, invoices and roster sync",
          "/estate — personal leads, listings, matches and proposed viewings",
          "/commercial — purchases, stock, customer quotes and invoices",
          "/market — latest available price candles",
          "/checkapps — test Google and Microsoft connections",
          "/broker — check a read-only Alpaca paper account",
          "/paper — simulated trades and positions",
        ].join("\n"),
      };
    if (kind === "estate") return estate(a.uid, q, tx);
    if (kind === "commercial") return commercial(a, q, prior || id, tx);
    if (kind === "paper") return paper(a, q, prior || id, tx);
    if (kind === "market") return market(q);
    need(false, "Unknown workspace command.");
  };
  const preview = await execute();
  const snapshot = digest(JSON.stringify(preview));
  await adminDb.runTransaction(async (tx) => {
    await validate(tx, a, false);
    if (prior) {
      const ref = resultRef(a, prior);
      const source = await tx.get(ref);
      need(
        preview.review &&
          source.get("actor") === a.uid &&
          !source.get("resolved") &&
          source.get("pending.industry") === prompt &&
          source.get("pending.snapshot") === snapshot &&
          source.get("created") > Date.now() - 3600000,
        "Review expired or records changed. Request another review.",
      );
      const saved = await execute(tx);
      need(
        saved.version === preview.version,
        "The ledger changed during review. Review again.",
      );
      tx.update(ref, { resolved: true, receiptId: id });
      audit(tx, a, kind, [id, prior]);
      saveResult(tx, a, id, saved);
    } else {
      saveResult(
        tx,
        a,
        id,
        preview,
        undefined,
        preview.review
          ? { industry: prompt, revision: a.revision, snapshot }
          : undefined,
      );
    }
  });
}
