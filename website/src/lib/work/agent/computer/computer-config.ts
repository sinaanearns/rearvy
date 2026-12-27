/**
 * Limits for the agent's cloud computer: one small Linux virtual machine per
 * user, resumed for each piece of work and stopped straight after.
 */

/** Hard ceiling for one command. Also what a call reserves from the allowance. */
export const COMPUTER_MAX_COMMAND_SECONDS = 60;
export const COMPUTER_DEFAULT_COMMAND_SECONDS = 30;
/** Boot, file transfer, and stop time on top of the command itself. */
export const COMPUTER_OVERHEAD_SECONDS = 30;
/** A call is not started with less than this left in the allowance. */
export const COMPUTER_MIN_SESSION_SECONDS = 15;

export const COMPUTER_MAX_COMMAND_CHARS = 8_000;
export const COMPUTER_MAX_OUTPUT_CHARS = 20_000;
export const COMPUTER_MAX_FILE_BYTES = 2 * 1024 * 1024;
export const COMPUTER_MAX_LIST_ENTRIES = 200;

/** Where the agent's files live. Relative paths resolve inside it. */
export const COMPUTER_WORKDIR = "/vercel/sandbox";

/** One vCPU keeps the worst-case cost of a minute low. */
export const COMPUTER_VCPUS = 1;

/**
 * The computer can fetch packages and source, and nothing else. It holds no
 * credentials, so the point of the list is to stop a free machine from being
 * used to reach other people's servers, not to protect secrets inside it.
 */
export const COMPUTER_ALLOWED_DOMAINS: readonly string[] = [
  "registry.npmjs.org",
  "*.npmjs.org",
  "registry.yarnpkg.com",
  "pypi.org",
  "files.pythonhosted.org",
  "github.com",
  "codeload.github.com",
  "*.githubusercontent.com",
];

/** Private ranges and the cloud metadata address are never reachable. */
export const COMPUTER_DENIED_SUBNETS: readonly string[] = [
  "10.0.0.0/8",
  "172.16.0.0/12",
  "192.168.0.0/16",
  "169.254.0.0/16",
  "127.0.0.0/8",
];

type Env = Record<string, string | undefined>;

const TRUE_VALUES = new Set(["1", "true", "yes", "on"]);

export function isAgentComputerEnabled(env: Env = process.env) {
  return TRUE_VALUES.has((env.AGENT_COMPUTER_ENABLED ?? "").trim().toLowerCase());
}

/**
 * Whether the runtime can authenticate to Vercel Sandbox: automatically on
 * Vercel (OIDC), or with an explicit token, team, and project elsewhere.
 */
export function hasSandboxCredentials(env: Env = process.env) {
  if (env.VERCEL || env.VERCEL_OIDC_TOKEN) return true;
  return Boolean(env.VERCEL_TOKEN && env.VERCEL_TEAM_ID && env.VERCEL_PROJECT_ID);
}

export function hasE2BCredentials(env: Env = process.env) {
  return Boolean(env.E2B_API_KEY?.trim());
}

export type ComputerAvailability =
  | { available: true }
  | { available: false; reason: string };

export function getAgentComputerAvailability(
  env: Env = process.env
): ComputerAvailability {
  if (!isAgentComputerEnabled(env)) {
    return {
      available: false,
      reason: "The cloud computer is not switched on yet (AGENT_COMPUTER_ENABLED).",
    };
  }
  if (!hasSandboxCredentials(env) && !hasE2BCredentials(env)) {
    return {
      available: false,
      reason:
        "The cloud computer has no provider credentials. Set E2B_API_KEY, deploy on Vercel, or set VERCEL_TOKEN, VERCEL_TEAM_ID, and VERCEL_PROJECT_ID.",
    };
  }
  return { available: true };
}

/** A paying account gets a larger cloud-computer allowance than the free beta. */
export const PAID_COMPUTER_SECONDS = 60 * 60;
