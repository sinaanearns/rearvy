"use client";

import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
import { useAuth } from "@/components/auth-provider";

interface EarningsSummary {
  gross_microusd: number;
  fee_microusd: number;
  net_microusd: number;
  held_microusd: number;
  payable_microusd: number;
  paid_out_microusd: number;
}

function usd(microusd: number) {
  return (microusd / 1_000_000).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

/**
 * What this business earned from tools people paid for with Rearvy credits.
 * Shown only once there is something to show.
 */
export function ServiceEarningsCard() {
  const { user } = useAuth();
  const [summary, setSummary] = useState<EarningsSummary | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const response = await fetch("/api/business/earnings", {
          headers: { Authorization: `Bearer ${token}` },
          cache: "no-store",
        });
        if (!response.ok) return;
        const payload = (await response.json()) as EarningsSummary;
        if (!cancelled) setSummary(payload);
      } catch {
        // Earnings are informational; the rest of the dashboard still works.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!summary || summary.gross_microusd === 0) return null;

  const rows: Array<[string, number]> = [
    ["Paid by people", summary.gross_microusd],
    ["Rearvy fee", summary.fee_microusd],
    ["Your earnings", summary.net_microusd],
    ["On hold (refund window)", summary.held_microusd],
    ["Ready to pay out", summary.payable_microusd],
    ["Paid out", summary.paid_out_microusd],
  ];

  return (
    <section className="rearvy-sky-glass mb-6 rounded-2xl p-6">
      <p className="flex items-center gap-2 text-sm font-semibold text-white">
        <Wallet className="h-4 w-4 text-white/70" aria-hidden />
        Earnings from Rearvy credits
      </p>
      <p className="mt-1 text-xs text-white/65">
        From tools people paid for with their Rearvy credits. Earnings become payable after the refund window, and
        Rearvy pays them out to you.
      </p>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
            <dt className="text-[11px] text-white/60">{label}</dt>
            <dd className="mt-1 text-sm font-semibold text-white">{usd(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
