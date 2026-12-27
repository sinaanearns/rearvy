import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";

/**
 * What a business has earned from tools people paid for with Rearvy credits.
 * Written only by `settleServicePayment` (earnings) and by an admin recording
 * a payout; read by the business dashboard.
 */

export interface ServiceEarningsSummary {
  gross_microusd: number;
  fee_microusd: number;
  net_microusd: number;
  /** Earned but still inside the hold period. */
  held_microusd: number;
  /** Past the hold period and not yet paid out. */
  payable_microusd: number;
  paid_out_microusd: number;
}

function micros(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function earningsRef(ownerUserId: string) {
  return adminDb.collection(COLLECTIONS.SERVICE_EARNINGS).doc(ownerUserId);
}

/** Pure: the summary from the stored totals and the net still on hold. */
export function summarizeEarnings(
  totals: Record<string, unknown> | undefined,
  heldNetMicrousd: number
): ServiceEarningsSummary {
  const net = micros(totals?.net_microusd);
  const paidOut = micros(totals?.paid_out_microusd);
  const held = Math.min(net, Math.max(0, heldNetMicrousd));
  return {
    gross_microusd: micros(totals?.gross_microusd),
    fee_microusd: micros(totals?.fee_microusd),
    net_microusd: net,
    held_microusd: held,
    payable_microusd: Math.max(0, net - held - paidOut),
    paid_out_microusd: paidOut,
  };
}

function heldQuery(ownerUserId: string, nowIso: string) {
  return earningsRef(ownerUserId)
    .collection("ledger")
    .where("payable_at", ">", nowIso);
}

function sumHeld(docs: FirebaseFirestore.QueryDocumentSnapshot[]) {
  return docs.reduce((total, doc) => {
    const data = doc.data();
    return data.type === "earning" ? total + micros(data.net_microusd) : total;
  }, 0);
}

export async function readServiceEarnings(ownerUserId: string, now = Date.now()): Promise<ServiceEarningsSummary> {
  const nowIso = new Date(now).toISOString();
  const [totals, held] = await Promise.all([earningsRef(ownerUserId).get(), heldQuery(ownerUserId, nowIso).get()]);
  return summarizeEarnings(totals.data(), sumHeld(held.docs));
}

/**
 * Records money Rearvy paid a business outside the app (a bank transfer).
 * Refuses more than is payable, so a payout can never exceed what buyers can
 * no longer take back.
 */
export async function recordServicePayout(input: {
  ownerUserId: string;
  amountMicrousd: number;
  reference: string;
  adminUserId: string;
}): Promise<{ ok: true; summary: ServiceEarningsSummary } | { ok: false; payableMicrousd: number }> {
  const amount = micros(input.amountMicrousd);
  const ref = earningsRef(input.ownerUserId);
  const nowIso = new Date().toISOString();
  return adminDb.runTransaction(async (transaction) => {
    const [totals, held] = await Promise.all([
      transaction.get(ref),
      transaction.get(heldQuery(input.ownerUserId, nowIso)),
    ]);
    const before = summarizeEarnings(totals.data(), sumHeld(held.docs));
    if (amount <= 0 || amount > before.payable_microusd) {
      return { ok: false as const, payableMicrousd: before.payable_microusd };
    }
    const paidOut = before.paid_out_microusd + amount;
    transaction.set(ref, { paid_out_microusd: paidOut, updated_at: nowIso }, { merge: true });
    transaction.set(ref.collection("ledger").doc(), {
      type: "payout",
      amount_microusd: amount,
      reference: input.reference.slice(0, 200),
      recorded_by: input.adminUserId,
      created_at: nowIso,
    });
    return { ok: true as const, summary: { ...before, paid_out_microusd: paidOut, payable_microusd: before.payable_microusd - amount } };
  });
}
