import { computerNameForUser } from "../computer-driver";
import type { DomPage } from "../desktop/desktop-driver";

/**
 * Talks to the Rearvy desktop host (infra/oracle-desktop-host): one machine, for
 * example an Oracle Cloud Always Free instance, that runs a private desktop
 * container per owner. The host is reached over HTTPS with a shared secret.
 */

type Env = Record<string, string | undefined>;
type Fetch = typeof fetch;

export class OracleHostError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null
  ) {
    super(message);
    this.name = "OracleHostError";
  }
}

/** One container per owner, named from the user id alone (the same one-computer-per-account rule as everywhere else). */
export function oracleComputerNameFor(userId: string) {
  return computerNameForUser(userId);
}

export function oracleHostConfigured(env: Env = process.env) {
  return Boolean(env.ORACLE_DESKTOP_URL?.trim() && env.ORACLE_DESKTOP_TOKEN?.trim());
}

function baseUrl(env: Env) {
  const raw = env.ORACLE_DESKTOP_URL?.trim() ?? "";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new OracleHostError("ORACLE_DESKTOP_URL is not a valid address.");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  // The secret travels in a header, so it must never go over plain http to another machine.
  if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
    throw new OracleHostError("ORACLE_DESKTOP_URL must use https.");
  }
  return url.toString().replace(/\/+$/, "");
}

export type OracleExecResult = { exitCode: number | null; stdout: string; stderr: string; timedOut: boolean };

export type OracleHostClient = ReturnType<typeof createOracleHostClient>;

export function createOracleHostClient(env: Env = process.env, fetchImpl: Fetch = fetch) {
  const token = env.ORACLE_DESKTOP_TOKEN?.trim() ?? "";
  if (!token) throw new OracleHostError("ORACLE_DESKTOP_TOKEN is not set.");
  const root = baseUrl(env);

  async function call(
    name: string,
    op: string,
    init: { method?: string; body?: BodyInit; json?: unknown; query?: Record<string, string>; timeoutMs?: number } = {}
  ) {
    const query = init.query ? `?${new URLSearchParams(init.query)}` : "";
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (init.json !== undefined) headers["Content-Type"] = "application/json";
    let response: Response;
    try {
      response = await fetchImpl(`${root}/v1/computers/${name}${op ? `/${op}` : ""}${query}`, {
        method: init.method ?? "GET",
        headers,
        body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
        signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
        cache: "no-store",
      });
    } catch (error) {
      const isLocalHost = /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/.test(root);
      throw new OracleHostError(
        isLocalHost
          ? "Your computer's Docker host is not running. Start Docker Desktop, then run infra/oracle-desktop-host/start-local.sh."
          : `The desktop host is unreachable: ${(error as Error)?.message ?? error}`
      );
    }
    if (!response.ok) {
      const detail = await response.json().then((body: { error?: string }) => body?.error).catch(() => undefined);
      throw new OracleHostError(detail ?? `The cloud desktop host answered ${response.status}.`, response.status);
    }
    return response;
  }

  return {
    async start(name: string) {
      await call(name, "start", { method: "POST", timeoutMs: 90_000 });
    },
    async stop(name: string) {
      await call(name, "stop", { method: "POST", timeoutMs: 30_000 });
    },
    async destroy(name: string) {
      await call(name, "", { method: "DELETE", timeoutMs: 60_000 });
    },
    async act(name: string, action: unknown) {
      await call(name, "act", { method: "POST", json: { action }, timeoutMs: 30_000 });
    },
    async screenshot(name: string) {
      const response = await call(name, "screenshot", { timeoutMs: 20_000 });
      return Buffer.from(await response.arrayBuffer());
    },
    async dom(name: string, op: unknown): Promise<DomPage> {
      const response = await call(name, "dom", { method: "POST", json: { op }, timeoutMs: 60_000 });
      return ((await response.json()) as { page: DomPage }).page;
    },
    async exec(name: string, command: string, timeoutSeconds: number): Promise<OracleExecResult> {
      const response = await call(name, "exec", {
        method: "POST",
        json: { command, timeoutSeconds },
        timeoutMs: (timeoutSeconds + 15) * 1000,
      });
      return (await response.json()) as OracleExecResult;
    },
    async putFile(name: string, path: string, content: Buffer) {
      await call(name, "file", { method: "PUT", query: { path }, body: new Uint8Array(content), timeoutMs: 30_000 });
    },
    /** Null when the file does not exist. */
    async getFile(name: string, path: string) {
      try {
        const response = await call(name, "file", { query: { path }, timeoutMs: 30_000 });
        return Buffer.from(await response.arrayBuffer());
      } catch (error) {
        if (error instanceof OracleHostError && error.status === 404) return null;
        throw error;
      }
    },
    async list(name: string, path: string) {
      const response = await call(name, "list", { query: { path } });
      return ((await response.json()) as { listing: string }).listing;
    },
  };
}
