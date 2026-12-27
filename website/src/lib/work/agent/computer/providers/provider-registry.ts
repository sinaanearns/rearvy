import { hasSandboxCredentials } from "../computer-config";
import { createVercelSandboxDriver, type ComputerDriver } from "../computer-driver";
import type { DesktopDriver } from "../desktop/desktop-driver";
import { createOracleDesktopDriver, createOracleShellDriver } from "../desktop/oracle-desktop-driver";
import { createE2BDriver } from "./e2b-driver";
import { oracleHostConfigured } from "./oracle-host-client";

/**
 * Every machine provider Rearvy can hand an agent, in the order free capacity
 * is used. Each one has a monthly free budget in seconds that Rearvy refuses
 * to exceed, so running out of a free tier moves work to the next provider, or
 * to the user's own PC, instead of onto a bill.
 */
export type ComputerCapability = "shell" | "desktop" | "browser";
export type ComputerProviderId = "oracle" | "oracle-desktop" | "e2b" | "vercel-sandbox" | "browserbase";

type Env = Record<string, string | undefined>;

export type ComputerProvider = {
  id: ComputerProviderId;
  label: string;
  capability: ComputerCapability;
  enabled(env: Env): boolean;
  /**
   * Seconds per UTC month Rearvy may use for free. Null means no provider cap
   * (the per-user allowance and the sponsored ceiling still apply).
   */
  monthlyFreeSeconds(env: Env): number | null;
  /** Machines this provider may run at once across all users. */
  maxConcurrent(env: Env): number;
  /**
   * False for a provider with no cap whose usage is not worth counting (a machine we already own): the monthly
   * budget bookkeeping is skipped, which saves two database round trips on every step.
   */
  trackUsage?: boolean;
  /** Shell providers only. */
  createDriver?(env: Env): ComputerDriver;
  /** Desktop providers only. */
  createDesktopDriver?(env: Env): DesktopDriver;
};

/** Reads a non-negative whole number; anything else is `fallback`. */
export function readSecondsEnv(value: string | undefined, fallback: number | null) {
  const trimmed = value?.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

export const COMPUTER_PROVIDERS: readonly ComputerProvider[] = [
  {
    // Rearvy's own desktop host (infra/oracle-desktop-host, e.g. Oracle Cloud Always Free). Hardware that is already
    // paid for, so it is tried first and has no provider budget unless one is set.
    id: "oracle-desktop",
    label: "Rearvy desktop host",
    capability: "desktop",
    enabled: (env) => oracleHostConfigured(env),
    monthlyFreeSeconds: (env) => readSecondsEnv(env.ORACLE_FREE_MONTHLY_SECONDS, null),
    maxConcurrent: (env) => readSecondsEnv(env.ORACLE_MAX_CONCURRENT, 6) ?? 6,
    // Only counted when an operator sets a monthly cap.
    trackUsage: false,
    createDesktopDriver: (env) => createOracleDesktopDriver(env),
  },
  {
    id: "oracle",
    label: "Rearvy desktop host",
    capability: "shell",
    enabled: (env) => oracleHostConfigured(env),
    monthlyFreeSeconds: (env) => readSecondsEnv(env.ORACLE_FREE_MONTHLY_SECONDS, null),
    maxConcurrent: (env) => readSecondsEnv(env.ORACLE_MAX_CONCURRENT, 6) ?? 6,
    // Only counted when an operator sets a monthly cap.
    trackUsage: false,
    createDriver: (env) => createOracleShellDriver(env),
  },
  {
    id: "e2b",
    label: "E2B",
    capability: "shell",
    enabled: (env) => Boolean(env.E2B_API_KEY?.trim()),
    // A new provider is opt-in to spend: without a stated free budget it runs nothing.
    monthlyFreeSeconds: (env) => readSecondsEnv(env.E2B_FREE_MONTHLY_SECONDS, 0),
    maxConcurrent: (env) => readSecondsEnv(env.E2B_MAX_CONCURRENT, 20) ?? 20,
    createDriver: (env) => createE2BDriver(env),
  },
  {
    id: "vercel-sandbox",
    label: "Vercel Sandbox",
    capability: "shell",
    enabled: (env) => hasSandboxCredentials(env),
    // Kept uncapped when unset so existing deployments behave as before.
    monthlyFreeSeconds: (env) =>
      readSecondsEnv(env.VERCEL_SANDBOX_FREE_MONTHLY_SECONDS, null),
    maxConcurrent: (env) => readSecondsEnv(env.VERCEL_SANDBOX_MAX_CONCURRENT, 50) ?? 50,
    createDriver: () => createVercelSandboxDriver(),
  },
  {
    id: "browserbase",
    label: "Browserbase",
    capability: "browser",
    enabled: (env) =>
      Boolean(env.BROWSERBASE_API_KEY?.trim() && env.BROWSERBASE_PROJECT_ID?.trim()),
    monthlyFreeSeconds: (env) => readSecondsEnv(env.BROWSERBASE_FREE_MONTHLY_SECONDS, null),
    maxConcurrent: (env) => readSecondsEnv(env.BROWSERBASE_MAX_CONCURRENT, 25) ?? 25,
  },
];

export function getComputerProvider(id: string): ComputerProvider | null {
  return COMPUTER_PROVIDERS.find((provider) => provider.id === id) ?? null;
}

export function enabledProviders(capability: ComputerCapability, env: Env = process.env) {
  return COMPUTER_PROVIDERS.filter(
    (provider) => provider.capability === capability && provider.enabled(env)
  );
}
