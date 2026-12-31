import { need, type Grid } from "../manpower/domain";
import { rootFor, digest, type Actor } from "../manpower/store";
import type { Transaction } from "firebase-admin/firestore";
import type { Report } from "./chat";

type Order = {
  id: string;
  party: string;
  quantity: number;
  price: number;
  stage: "ordered" | "quoted" | "invoiced" | "received" | "paid";
};
export type Balance = {
  version: number;
  units: number;
  cost: number;
  realized: number;
  currency: string;
};
type Stock = Balance & { orders: Record<string, Order> };
export function cents(value: string) {
  need(
    /^\d{1,8}(?:\.\d{1,2})?$/.test(value),
    "Enter a positive price with up to two decimal places.",
  );
  const n = Math.round(Number(value) * 100);
  need(n > 0, "Price must be positive.");
  return n;
}
export function units(value: string) {
  need(/^[1-9]\d{0,5}$/.test(value), "Enter 1–999999 whole units.");
  return Number(value);
}
export function safe(n: number) {
  need(Number.isSafeInteger(n), "Amount exceeds the ledger limit.");
  return n;
}
export function money(n: number) {
  safe(n);
  return (
    (n < 0 ? "-" : "") +
    Math.floor(Math.abs(n) / 100) +
    "." +
    String(Math.abs(n) % 100).padStart(2, "0")
  );
}
export function move(
  b: Balance,
  buy: boolean,
  quantity: number,
  price: number,
) {
  const total = safe(quantity * price);
  if (buy) {
    b.units = safe(b.units + quantity);
    b.cost = safe(b.cost + total);
  } else {
    need(quantity <= b.units, "Insufficient units. Check the current balance.");
    const cost = Number(
      (BigInt(b.cost) * BigInt(quantity) + BigInt(Math.floor(b.units / 2))) /
        BigInt(b.units),
    );
    b.units -= quantity;
    b.cost -= cost;
    b.realized = safe(b.realized + total - cost);
  }
}
const help = [
  "Commercial ledger · internal records only. Use the order ID shown after saving.",
  "/commercial purchase BOLT 20 AED 10 from Gulf Supply",
  "/commercial receive BOLT ORDER_ID",
  "/commercial quote BOLT 5 AED 16 to City Works",
  "/commercial sell BOLT QUOTE_ID",
  "/commercial paid BOLT QUOTE_ID",
  "/commercial stock BOLT",
  "/commercial history BOLT",
].join("\n");
export async function commercial(
  a: Actor,
  q: string,
  id: string,
  tx?: Transaction,
): Promise<Report> {
  need(a.owner, "Only the workspace owner can operate the commercial ledger.");
  if (!q || /^help$/i.test(q)) return { text: help };
  const start =
    /^(purchase|quote) ([a-z0-9_-]{1,40}) (\d+) ([a-z]{3}) ([\d.]+) (from|to) (.{1,120})$/i.exec(
      q,
    );
  const step = /^(receive|sell|paid) ([a-z0-9_-]{1,40}) ([a-f0-9-]{36})$/i.exec(
    q,
  );
  const show = /^(stock|history) ([a-z0-9_-]{1,40})$/i.exec(q);
  const args = start || step || show;
  need(args, help);
  const op = args[1].toLowerCase(),
    sku = args[2].toUpperCase();
  const ref = rootFor(a).collection("commercial").doc(digest(sku));
  const snap = tx ? await tx.get(ref) : await ref.get();
  const b: Stock = (snap.data() as Stock) ?? {
    version: 0,
    units: 0,
    cost: 0,
    realized: 0,
    currency: args[4]?.toUpperCase() || "",
    orders: {},
  };
  const summary = () =>
    sku +
    " · " +
    b.units +
    " in stock · " +
    b.currency +
    " " +
    money(b.cost) +
    " stock value · " +
    money(b.realized) +
    " gross profit before tax and fees";
  const events = ref.collection("events");
  if (show) {
    need(snap.exists, "No commercial records for " + sku + ".");
    if (op === "history") {
      const log = await events.orderBy("version", "desc").limit(100).get();
      return {
        text: summary() + "\nLatest 100 movements",
        grid: log.docs.map((d) => d.data() as Grid),
      };
    }
    return {
      text: summary(),
      grid: Object.values(b.orders).map((o) => ({
        ...o,
        price: money(o.price),
        total: money(o.quantity * o.price),
      })),
    };
  }
  const version = b.version;
  let order: Order;
  if (start) {
    const purchase = op === "purchase";
    need(
      !/[<>\[\]\x00-\x1f]/.test(args[7]),
      "Use a plain-text customer or supplier name.",
    );
    need(args[6].toLowerCase() === (purchase ? "from" : "to"), help);
    need(
      b.currency === args[4].toUpperCase(),
      "This item is tracked in " + b.currency + ".",
    );
    need(
      Object.keys(b.orders).length < 500,
      "Too many outstanding orders for this SKU.",
    );
    order = {
      id,
      party: args[7],
      quantity: units(args[3]),
      price: cents(args[5]),
      stage: purchase ? "ordered" : "quoted",
    };
    b.orders[id] = order;
  } else {
    order = b.orders[args[3]];
    need(
      order &&
        order.stage ===
          (op === "receive"
            ? "ordered"
            : op === "sell"
              ? "quoted"
              : "invoiced"),
      "Choose an open order in the correct stage from /commercial stock " +
        sku +
        ".",
    );
    if (op !== "paid") move(b, op === "receive", order.quantity, order.price);
    order.stage =
      op === "receive" ? "received" : op === "sell" ? "invoiced" : "paid";
    if (op !== "sell") delete b.orders[order.id];
  }
  const total = money(order.quantity * order.price);
  const row = {
    ...order,
    sku,
    price: money(order.price),
    currency: b.currency,
    total,
  };
  const heading = (
    {
      purchase: "Purchase order",
      quote: "Quotation",
      sell: "Invoice",
      receive: "Goods receipt",
      paid: "Payment received",
    } as Record<string, string>
  )[op];
  const pdf =
    "# " +
    (tx ? "" : "Draft ") +
    heading +
    "\n" +
    order.id +
    "\n" +
    order.party +
    "\n" +
    sku +
    " · " +
    order.quantity +
    " × " +
    b.currency +
    " " +
    money(order.price) +
    "\nSubtotal " +
    b.currency +
    " " +
    total +
    "\nExcludes tax and fees.";
  if (tx) {
    b.version++;
    tx.set(ref, b);
    tx.create(events.doc(id), {
      ...row,
      op,
      version: b.version,
      at: new Date().toISOString(),
      actor: a.uid,
    });
  }
  return {
    version,
    review: !tx,
    text:
      (tx ? "Saved " : "Review ") +
      heading +
      " for " +
      order.party +
      " · " +
      b.currency +
      " " +
      total +
      ". No external action.\n" +
      summary(),
    grid: [row],
    pdf,
  };
}
