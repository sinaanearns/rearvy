import { getIdToken } from "@/lib/firebase/auth";

/** An authenticated JSON request to Rearvy's own API. Throws with the server's plain message. */
export async function insightsFetch<T = Record<string, unknown>>(url: string, init?: RequestInit): Promise<T> {
  const token = await getIdToken();
  if (!token) throw new Error("Sign in to see your insights.");
  const response = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : "That did not work.");
  return payload as T;
}

export function formatMoney(value: number, currency: string | null) {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency ?? "USD", maximumFractionDigits: 0 }).format(value);
  } catch {
    return value.toLocaleString();
  }
}

export function formatChange(pct: number | null) {
  if (pct === null) return null;
  return `${pct > 0 ? "+" : ""}${pct}% vs previous 30 days`;
}
