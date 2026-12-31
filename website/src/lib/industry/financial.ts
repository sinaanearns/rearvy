import { need, type Grid } from "../manpower/domain";
import { digest, rootFor, type Actor } from "../manpower/store";
import {
  fetchMarketCandlesForTimeframe,
  buildMarketDataFromCandles,
} from "../trading/market-data";
import { cents, units, move, money, type Balance } from "./ledger";
import type { Report } from "./chat";
import type { Timeframe } from "@/types/trading";
import type { Transaction } from "firebase-admin/firestore";

export async function market(q: string): Promise<Report> {
  if (!q || q === "help")
    return {
      text: "Use /market AAPL D1 or /market BTCUSDT H1. Supported intervals are M15, M30, H1, H4, D1 and W1.",
    };
  const args =
    /^([A-Z0-9][A-Z0-9.=-]{0,14}(?:\/[A-Z]{3,4})?)(?: (M15|M30|H1|H4|D1|W1))?$/.exec(
      q.toUpperCase(),
    );
  need(args, "Use /market SYMBOL H1.");
  const symbol = args[1],
    interval = (args[2] || "H1") as Timeframe;
  try {
    const { candles, sourceLabel } = await fetchMarketCandlesForTimeframe(
      symbol,
      interval,
    );
    const latest = candles.at(-1)!;
    const data = buildMarketDataFromCandles(
      symbol,
      candles,
      sourceLabel,
      interval,
    );
    const proxy =
      sourceLabel === "Binance" && symbol.endsWith("USD")
        ? " (USDT proxy)"
        : sourceLabel === "Yahoo Finance" && symbol.endsWith("USDT")
          ? " (USD proxy)"
          : "";
    return {
      text:
        symbol +
        proxy +
        " · " +
        interval +
        " · " +
        sourceLabel +
        "\nLatest available candle starts " +
        new Date(latest.time * 1000).toISOString() +
        ". Prices may be delayed. No order placed.",
      grid: [
        {
          open: latest.open,
          high: latest.high,
          low: latest.low,
          close: latest.close,
          trend: data.trend ?? "Unknown",
          RSI: data.rsi ?? "Insufficient history",
        },
      ],
    };
  } catch {
    return {
      text:
        "Market data unavailable for " +
        symbol +
        ". Check the symbol or try later. No price assumed.",
    };
  }
}
const guide = [
  "Paper trading only. Use your own simulated fills, in whole units. No broker orders or cash transfers.",
  "/paper buy ACME 10 USD 20",
  "/paper sell ACME 4 USD 23",
  "/paper position ACME at 22",
  "/paper portfolio",
  "/paper history ACME",
].join("\n");
type Position = Balance & { symbol: string };
export async function paper(
  a: Actor,
  q: string,
  id: string,
  tx?: Transaction,
): Promise<Report> {
  if (!q || /^help$/i.test(q)) return { text: guide };
  const positions = rootFor(a)
    .collection("paperUsers")
    .doc(digest(a.uid))
    .collection("positions");
  const row = (b: Position) => ({
    symbol: b.symbol,
    currency: b.currency,
    units: b.units,
    cost: money(b.cost),
    realized: money(b.realized),
  });
  if (/^portfolio$/i.test(q)) {
    const all = await positions.limit(501).get();
    need(
      all.size <= 500,
      "Check positions by symbol for portfolios over 500 symbols.",
    );
    return {
      text: "Paper portfolio · simulated fills before fees",
      grid: all.docs.map((d) => row(d.data() as Position)),
    };
  }
  const order =
    /^(buy|sell) ([A-Z0-9][A-Z0-9.-]{0,14}) (\d+) ([A-Z]{3}) ([\d.]+)$/i.exec(
      q,
    );
  const show =
    /^(position|history) ([A-Z0-9][A-Z0-9.-]{0,14})(?: at ([\d.]+))?$/i.exec(q);
  const args = order || show;
  need(args, guide);
  const symbol = args[2].toUpperCase(),
    ref = positions.doc(symbol);
  const snap = tx ? await tx.get(ref) : await ref.get();
  const b: Position = (snap.data() as Position) ?? {
    symbol,
    units: 0,
    currency: args[4]?.toUpperCase() || "",
    cost: 0,
    realized: 0,
    version: 0,
  };
  const version = b.version;
  const fills = ref.collection("fills");
  if (show) {
    need(snap.exists, "No paper trades recorded for " + symbol + ".");
    if (/^history$/i.test(show[1])) {
      const recent = await fills.orderBy("version", "desc").limit(100).get();
      return {
        text: "Latest 100 simulated fills for " + symbol,
        grid: recent.docs.map((d) => d.data() as Grid),
      };
    }
    const price = show[3] ? cents(show[3]) : undefined;
    return {
      text:
        "Paper position · " +
        symbol +
        (price
          ? " · unrealized " +
            b.currency +
            " " +
            money(price * b.units - b.cost) +
            " at supplied price " +
            money(price)
          : ""),
      grid: [row(b)],
    };
  }
  const buy = /^buy$/i.test(args[1]),
    quantity = units(args[3]),
    price = cents(args[5]);
  need(
    b.currency === args[4].toUpperCase(),
    "This paper position uses " + b.currency + ".",
  );
  move(b, buy, quantity, price);
  if (tx) {
    b.version++;
    tx.set(ref, b);
    tx.create(fills.doc(id), {
      symbol,
      side: buy ? "buy" : "sell",
      quantity,
      currency: b.currency,
      price: money(price),
      version: b.version,
      at: new Date().toISOString(),
    });
  }
  return {
    version,
    review: !tx,
    text:
      (tx ? "Saved" : "Review") +
      " paper " +
      (buy ? "buy" : "sell") +
      " of " +
      quantity +
      " " +
      symbol +
      " at " +
      b.currency +
      " " +
      money(price) +
      ". Simulation only. No broker order.",
    grid: [row(b)],
  };
}
