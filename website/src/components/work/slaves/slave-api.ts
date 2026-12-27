import { getIdToken } from "@/lib/firebase/auth";
import { WORK_REFRESH_EVENT } from "@/lib/visible-polling";
import type { Coworker } from "@/lib/work/coworkers/coworker-model";

/** A worker as the API returns it. The product calls these Slaves; see coworker-labels.ts. */
export type Slave = Coworker;

export type AbilityInfo = {
  id: string;
  name: string;
  description: string;
  category: string;
  availability: "ready" | "desktop" | "configured";
};

export type AuthFetch = (
  url: string,
  init?: RequestInit
) => Promise<Record<string, unknown>>;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Authenticated JSON fetch that throws a readable ApiError for any non-2xx. */
export const authFetch: AuthFetch = async (url, init) => {
  const token = await getIdToken();
  if (!token) throw new ApiError("Sign in to manage your workers.", 401);

  const headers = new Headers(init?.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (typeof window !== "undefined" && window.electron) {
    headers.set("x-rearvy-desktop", "1");
  }
  // A form body needs the browser to set its own multipart boundary.
  if (init?.body && !headers.has("Content-Type") && !(init.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(url, { ...init, headers, cache: "no-store" });
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const record = isRecord(payload) ? payload : {};
  if (!response.ok) {
    const message =
      typeof record.error === "string" && record.error.trim()
        ? record.error.trim()
        : typeof record.message === "string" && record.message.trim()
          ? record.message.trim()
          : `Request failed (${response.status}).`;
    throw new ApiError(
      message,
      response.status,
      typeof record.code === "string" ? record.code : null
    );
  }
  if (init?.method && !["GET", "HEAD"].includes(init.method.toUpperCase()) && typeof window !== "undefined") {
    window.dispatchEvent(new Event(WORK_REFRESH_EVENT));
  }
  return record;
};

export function readSlaves(payload: Record<string, unknown>): {
  slaves: Slave[];
  abilities: AbilityInfo[];
  limit: number;
} {
  const slaves = Array.isArray(payload.coworkers)
    ? payload.coworkers.filter(
        (value): value is Slave =>
          isRecord(value) &&
          typeof value.id === "string" &&
          typeof value.name === "string" &&
          typeof value.version === "number"
      )
    : [];
  const abilities = Array.isArray(payload.abilities)
    ? payload.abilities.filter(
        (value): value is AbilityInfo =>
          isRecord(value) && typeof value.id === "string" && typeof value.name === "string"
      )
    : [];
  return {
    slaves,
    abilities,
    limit: typeof payload.limit === "number" ? payload.limit : 12,
  };
}

/** A short, human reading of when something happened. */
export function relativeTime(value: string | null | undefined, now = Date.now()) {
  if (!value) return "";
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return "";
  const seconds = Math.round((now - time) / 1000);
  const future = seconds < 0;
  const abs = Math.abs(seconds);
  const unit =
    abs < 45
      ? "moments"
      : abs < 3_600
        ? `${Math.round(abs / 60)} min`
        : abs < 86_400
          ? `${Math.round(abs / 3_600)} h`
          : `${Math.round(abs / 86_400)} d`;
  if (unit === "moments") return future ? "in a moment" : "just now";
  return future ? `in ${unit}` : `${unit} ago`;
}
