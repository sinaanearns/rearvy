/**
 * The rules for paying another business's tool with Rearvy credits.
 *
 * Only purchased credit pays a third-party tool. Free credit (the welcome
 * grant and the daily refill) is Rearvy's gift for AI use; if it could pay a
 * tool, anyone could open accounts, spend the free credit on a paid tool they
 * own themselves, and cash it out as earnings.
 *
 * Every amount is an integer number of micro-dollars.
 */

/**
 * Rearvy's share of each tool payment, in basis points (1/100 of a percent).
 * 15% covers payment processing, refunds and review of paid services.
 * A business decision: change it here, and only here.
 */
export const SERVICE_PLATFORM_FEE_BPS = 1_500;

/**
 * How long earnings wait before they can be paid out. Purchased credit can be
 * refunded or disputed with the payment provider for some weeks after
 * purchase; paying a business out sooner would leave Rearvy covering money a
 * buyer took back.
 */
export const SERVICE_EARNINGS_HOLD_DAYS = 30;

/**
 * How long a tool payment stays held when its outcome cannot be confirmed.
 * After this the hold is released and the person is not charged: an
 * unconfirmed run is never billed.
 */
export const SERVICE_PAYMENT_HOLD_TTL_MS = 24 * 60 * 60 * 1_000;

const MICROS_PER_DOLLAR = 1_000_000;
const BPS_DENOMINATOR = 10_000;

/** A USD amount in dollars (as services quote it) to integer micro-dollars, rounded up. */
export function usdToMicrousd(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) throw new RangeError("A price must be a non-negative number.");
  // Rounded up so a hold always covers the quoted maximum.
  return Math.ceil(Number((amount * MICROS_PER_DOLLAR).toFixed(3)));
}

export function microusdToUsd(microusd: number): number {
  return microusd / MICROS_PER_DOLLAR;
}

/**
 * Splits a payment into Rearvy's fee and the business's earning. A business
 * paying for its own tool earns nothing: the whole amount is kept as the fee,
 * so self-payment can never move free money into earnings.
 */
export function splitServicePayment(
  grossMicrousd: number,
  payerIsOwner: boolean
): { feeMicrousd: number; netMicrousd: number } {
  const gross = Math.max(0, Math.floor(grossMicrousd));
  if (payerIsOwner) return { feeMicrousd: gross, netMicrousd: 0 };
  const fee = Math.ceil((gross * SERVICE_PLATFORM_FEE_BPS) / BPS_DENOMINATOR);
  return { feeMicrousd: fee, netMicrousd: gross - fee };
}

/** When an earning recorded at `recordedAtMs` may be paid out. */
export function earningPayableAt(recordedAtMs: number): number {
  return recordedAtMs + SERVICE_EARNINGS_HOLD_DAYS * 24 * 60 * 60 * 1_000;
}

/**
 * Which part of a charge comes out of purchased credit when ordinary AI use
 * is billed: free credit is spent first, so purchased credit is kept for what
 * only it can pay for.
 */
export function purchasedShareOfAiCharge(input: {
  chargedMicrousd: number;
  balanceMicrousd: number;
  purchasedMicrousd: number;
}): number {
  const free = Math.max(0, input.balanceMicrousd - input.purchasedMicrousd);
  return Math.min(input.purchasedMicrousd, Math.max(0, input.chargedMicrousd - free));
}

/**
 * The purchased credit a stored account holds. Accounts written before the
 * pool existed did not record it: they are given the smaller of their balance
 * and everything they ever bought, which assumes free credit was spent first,
 * the same rule applied from now on.
 */
export function purchasedBalanceOf(input: {
  storedPurchasedMicrousd: number | undefined;
  balanceMicrousd: number;
  totalPurchasedMicrousd: number;
}): number {
  const raw = input.storedPurchasedMicrousd ?? input.totalPurchasedMicrousd;
  return Math.max(0, Math.min(input.balanceMicrousd, Math.floor(raw)));
}

/** Whether a tool payment of `amount` can be held now. */
export function canHoldServicePayment(input: {
  amountMicrousd: number;
  balanceMicrousd: number;
  reservedMicrousd: number;
  purchasedMicrousd: number;
  reservedPurchasedMicrousd: number;
}): boolean {
  const spendable = input.balanceMicrousd - input.reservedMicrousd;
  const purchasedSpendable = input.purchasedMicrousd - input.reservedPurchasedMicrousd;
  return input.amountMicrousd > 0 && input.amountMicrousd <= spendable && input.amountMicrousd <= purchasedSpendable;
}
