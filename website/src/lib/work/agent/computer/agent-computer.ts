import { createHash, randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { redactSensitiveMemoryText } from "@/lib/sensitive-memory";
import {
  assertAgentMayStartWork,
  resolveAgentEntitlement,
  type AgentEntitlement,
} from "../agent-entitlement";
import { AgentLimitError, formatResetDate } from "../agent-errors";
import {
  getAgentUsageSummary,
  reserveAgentUsage,
  settleAgentUsage,
} from "../agent-usage-ledger";
import {
  COMPUTER_MAX_COMMAND_CHARS,
  COMPUTER_MAX_COMMAND_SECONDS,
  COMPUTER_MAX_FILE_BYTES,
  COMPUTER_MAX_OUTPUT_CHARS,
  COMPUTER_OVERHEAD_SECONDS,
  COMPUTER_DEFAULT_COMMAND_SECONDS,
  getAgentComputerAvailability,
} from "./computer-config";
import {
  type ComputerDriver,
  type ComputerOwner,
  type ComputerFileEntry,
  type ComputerSession,
} from "./computer-driver";
import { assertAiAllowanceForComputer, type AiAllowanceCheck } from "./ai-allowance-gate";
import { resolveComputerPath } from "./computer-paths";
import {
  pickProvider,
  settleProviderSeconds,
  type ProviderBudgetReservation,
} from "./providers/provider-budget";
import {
  enabledProviders,
  type ComputerCapability,
  type ComputerProvider,
} from "./providers/provider-registry";

const log = createServerLogger("AgentComputer");

type Env = Record<string, string | undefined>;

export type AgentComputerDeps = {
  /** A fixed machine, bypassing provider selection (tests, one-off tools). */
  driver?: ComputerDriver;
  /** The AI allowance the computer follows; defaults to the chat allowance. */
  aiAllowance?: AiAllowanceCheck;
  env?: Env;
  now?: () => number;
  newId?: () => string;
};

/**
 * Computer time has no monthly limit per user: it follows the AI allowance
 * (see ai-allowance-gate). Usage is still recorded in the ledger at this
 * effectively unlimited allowance, so totals stay visible and the shared
 * sponsored ceiling still applies.
 */
export const UNLIMITED_COMPUTER_SECONDS = 1_000_000_000;

export function computerAllowanceSeconds(_entitlement?: AgentEntitlement) {
  return UNLIMITED_COMPUTER_SECONDS;
}

function clampText(value: string) {
  const redacted = redactSensitiveMemoryText(value);
  return redacted.length > COMPUTER_MAX_OUTPUT_CHARS
    ? `${redacted.slice(0, COMPUTER_MAX_OUTPUT_CHARS)}\n[output truncated]`
    : redacted;
}

function requireAvailable(env: Env) {
  const availability = getAgentComputerAvailability(env);
  if (!availability.available) {
    throw new AgentLimitError("computer_unavailable", availability.reason);
  }
}

/**
 * The lease (and saved-computer) key for one owner's computer: the bare uid.
 * An `agentId` names a per-agent machine from before every account shared one
 * computer; only Reset still uses it, to clean those machines up.
 */
export function computerLeaseKey(
  userId: string,
  agentId?: string | null,
  capability: "shell" | "desktop" = "shell"
) {
  const agent = agentId?.trim();
  const base = agent
    ? `${userId}__agent_${createHash("sha256").update(agent, "utf8").digest("hex").slice(0, 24)}`
    : userId;
  // The desktop is a separate machine, so it has its own lease and saved home.
  return capability === "desktop" ? `${base}__desktop` : base;
}

function leaseHeldUntil(data: Record<string, unknown> | undefined) {
  return typeof data?.expires_at === "string" ? Date.parse(data.expires_at) : 0;
}

async function acquireLease(
  db: Firestore,
  lease: {
    key: string;
    userId: string;
    agentId: string | null;
    provider: string;
    cap: number;
  },
  sessionId: string,
  nowMs: number,
  ttlSeconds: number
) {
  const leases = db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES);
  const reference = leases.doc(lease.key);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists && leaseHeldUntil(snapshot.data()) > nowMs) {
      throw new AgentLimitError(
        "computer_busy",
        lease.agentId
          ? "This agent's computer is already working on something. Try again in a moment."
          : "Your agent's computer is already working on something. Try again in a moment."
      );
    }
    if (lease.cap >= 1) {
      // The shell and the desktop are separate machines; only `cap` run at once.
      const others = await transaction.get(leases.where("user_id", "==", lease.userId));
      const running = others.docs.filter(
        (doc) => doc.id !== lease.key && leaseHeldUntil(doc.data()) > nowMs
      ).length;
      if (running >= lease.cap) {
        throw new AgentLimitError(
          "computer_busy",
          `All ${lease.cap} of your cloud computers are busy. One frees up as soon as its current step finishes.`
        );
      }
    }
    transaction.set(reference, {
      user_id: lease.userId,
      agent_id: lease.agentId,
      provider: lease.provider,
      session_id: sessionId,
      created_at: new Date(nowMs).toISOString(),
      expires_at: new Date(nowMs + ttlSeconds * 1000).toISOString(),
    });
  });
}

async function releaseLease(db: Firestore, leaseKey: string, sessionId: string) {
  const reference = db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES).doc(leaseKey);
  try {
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      // Only the session that took the lease may free it; a later one keeps its own.
      if (snapshot.exists && snapshot.data()?.session_id === sessionId) {
        transaction.delete(reference);
      }
    });
  } catch (error) {
    log.warn("Could not release the computer lease; it will expire on its own:", error);
  }
}

export type ComputerRunContext = {
  session: ComputerSession;
  /** The longest a single command may run in this session, in seconds. */
  commandSeconds: number;
};

export type ComputerRunResult<T> = {
  value: T;
  /** Seconds charged to the allowance for this call. */
  secondsCharged: number;
  /** No per-user computer limit any more: always null (it follows the AI allowance). */
  secondsRemaining: number | null;
};

/** Which provider holds the owner's saved computer, so later calls find their files. */
async function readComputerHome(db: Firestore, leaseKey: string) {
  try {
    const snapshot = await db.collection(COLLECTIONS.WORK_COMPUTER_HOMES).doc(leaseKey).get();
    const provider = snapshot.data()?.provider;
    return typeof provider === "string" ? provider : null;
  } catch {
    return null;
  }
}

async function writeComputerHome(
  db: Firestore,
  leaseKey: string,
  input: { userId: string; agentId: string | null; provider: string; nowIso: string }
) {
  await db
    .collection(COLLECTIONS.WORK_COMPUTER_HOMES)
    .doc(leaseKey)
    .set({
      user_id: input.userId,
      agent_id: input.agentId,
      provider: input.provider,
      updated_at: input.nowIso,
    })
    .catch((error) => log.warn("Could not record the computer's provider:", error));
}

/**
 * Runs `work` on the owner's cloud computer, inside every guard the free beta
 * depends on: an entitled account, a reservation against the monthly allowance
 * and the shared ceiling before the machine starts, a reservation against a
 * provider's free monthly seconds, one session at a time per machine (and at
 * most the plan's cap per account), and a stop plus a settlement to actual
 * seconds afterwards.
 *
 * Every account has one computer, shared by all of its agents, whatever the plan.
 */
export async function withAgentComputer<T>(
  db: Firestore,
  userId: string,
  options: { commandSeconds?: number },
  work: (context: ComputerRunContext) => Promise<T>,
  deps: AgentComputerDeps = {}
): Promise<ComputerRunResult<T>> {
  return withMeteredMachine(
    db,
    userId,
    { ...options, capability: "shell" },
    {
      injected: deps.driver,
      fromProvider: (provider, env) => provider.createDriver?.(env) ?? null,
    },
    work,
    deps
  );
}

/** Anything that can bring up one owner's machine and stop it again. */
export type MachineOpener<S extends { stop(): Promise<void> }> = {
  open(input: ComputerOwner & { timeoutMs: number }): Promise<S>;
};

/**
 * The guard shared by every kind of agent machine (the shell computer and the
 * desktop with a screen): entitlement, allowance, provider free budget, lease
 * and cap, then a stop and settlement. Only how the machine opens differs.
 */
export async function withMeteredMachine<S extends { stop(): Promise<void> }, T>(
  db: Firestore,
  userId: string,
  options: {
    commandSeconds?: number;
    capability: Exclude<ComputerCapability, "browser">;
  },
  machines: {
    /** A fixed machine, bypassing provider selection (tests). */
    injected?: MachineOpener<S>;
    fromProvider: (provider: ComputerProvider, env: Env) => MachineOpener<S> | null;
  },
  work: (context: { session: S; commandSeconds: number }) => Promise<T>,
  deps: Omit<AgentComputerDeps, "driver"> = {}
): Promise<ComputerRunResult<T>> {
  const env = deps.env ?? process.env;
  const clock = deps.now ?? Date.now;
  requireAvailable(env);

  // The two checks do not depend on each other, so they read the database at the same time.
  const allowanceCheck = assertAiAllowanceForComputer(db, userId, deps.aiAllowance);
  allowanceCheck.catch(() => undefined);
  const entitlement = await resolveAgentEntitlement(db, userId);
  // Every account has its one computer; only an unreadable entitlement stops it.
  if (entitlement.computer === "none") assertAgentMayStartWork(entitlement);
  await allowanceCheck;
  const allowanceSeconds = computerAllowanceSeconds(entitlement);
  const nowIso = new Date(clock()).toISOString();

  const wantedCommandSeconds = Math.min(
    Math.max(1, Math.floor(options.commandSeconds ?? COMPUTER_DEFAULT_COMMAND_SECONDS)),
    COMPUTER_MAX_COMMAND_SECONDS
  );
  const reserveSeconds = wantedCommandSeconds + COMPUTER_OVERHEAD_SECONDS;
  // Boot and stop time come out of the same reservation as the command, so a
  // command can never run longer than the seconds that were set aside for it.
  const overheadSeconds = Math.min(
    COMPUTER_OVERHEAD_SECONDS,
    Math.floor(reserveSeconds / 2)
  );
  const commandSeconds = Math.max(
    1,
    Math.min(wantedCommandSeconds, reserveSeconds - overheadSeconds)
  );

  // One computer per account, shared by all of its agents.
  const agentId = null;
  const leaseKey = computerLeaseKey(userId, agentId, options.capability);
  const sessionId = (deps.newId ?? randomUUID)();
  const key = `computer:${sessionId}`;

  // Pick the machine: a fixed one, or the first provider with free seconds.
  let driver: MachineOpener<S>;
  let providerId: string;
  let providerReservation: ProviderBudgetReservation | null = null;
  if (machines.injected) {
    driver = machines.injected;
    providerId = "injected";
  } else {
    const pick = await pickProvider(db, options.capability, reserveSeconds, {
      env,
      nowMs: clock(),
      preferred: await readComputerHome(db, leaseKey),
    });
    const opener = pick ? machines.fromProvider(pick.provider, env) : null;
    if (!pick || !opener) {
      if (pick) await settleProviderSeconds(db, pick.reservation, 0).catch(() => undefined);
      throw new AgentLimitError(
        "computer_unavailable",
        enabledProviders(options.capability, env).length > 0
          ? "Rearvy's free cloud computers are all in use or out of free time this month. Run this on your own PC with Rearvy Desktop, or try again later. Nothing was charged."
          : options.capability === "desktop"
            ? "No cloud desktop is set up (ORACLE_DESKTOP_URL with ORACLE_DESKTOP_TOKEN). Nothing was charged."
            : "No cloud computer provider is set up. Nothing was charged."
      );
    }
    driver = opener;
    providerId = pick.provider.id;
    providerReservation = pick.reservation;
  }
  const releaseProvider = async (actualSeconds: number) => {
    if (!providerReservation) return;
    const reservation = providerReservation;
    providerReservation = null;
    await settleProviderSeconds(db, reservation, actualSeconds).catch((error) => {
      log.warn("Could not settle provider seconds; counted at the reserved amount:", error);
    });
  };

  try {
    await acquireLease(
      db,
      { key: leaseKey, userId, agentId, provider: providerId, cap: entitlement.computerCap },
      sessionId,
      clock(),
      reserveSeconds + 30
    );
  } catch (error) {
    await releaseProvider(0);
    throw error;
  }

  let reserved = false;
  try {
    const reservation = await reserveAgentUsage(db, {
      userId,
      key,
      kind: "coding_seconds",
      units: reserveSeconds,
      allowance: { ...entitlement.allowance, codingSeconds: allowanceSeconds },
      subject: { kind: "session", id: sessionId },
      now: nowIso,
    });
    if (reservation.status === "denied") {
      await releaseProvider(0);
      throw reservation.error;
    }
    reserved = true;

    const startedAt = clock();
    let session: S;
    try {
      session = await driver.open({
        userId,
        agentId,
        timeoutMs: reserveSeconds * 1000,
      });
    } catch (error) {
      // The machine never came up, so nothing ran and nothing is owed.
      await settleAgentUsage(db, { userId, key, outcome: "release" }).catch(() => undefined);
      await releaseProvider(0);
      reserved = false;
      throw new AgentLimitError(
        "computer_unavailable",
        `Your agent's computer could not start (${String((error as Error)?.message ?? "unknown error").slice(0, 200)}). Nothing was charged.`
      );
    }

    if (providerId !== "injected") {
      await writeComputerHome(db, leaseKey, {
        userId,
        agentId,
        provider: providerId,
        nowIso: new Date(clock()).toISOString(),
      });
    }

    let value: T;
    try {
      value = await work({ session, commandSeconds });
    } finally {
      await session.stop().catch((error) => {
        log.warn("Could not stop the agent computer cleanly:", error);
      });
      const elapsedSeconds = Math.max(1, Math.ceil((clock() - startedAt) / 1000));
      await releaseProvider(Math.min(elapsedSeconds, reserveSeconds));
      await settleAgentUsage(db, {
        userId,
        key,
        outcome: "commit",
        actualUnits: Math.min(elapsedSeconds, reserveSeconds),
        now: new Date(clock()).toISOString(),
      }).catch((error) => {
        // The periodic sweep commits it at the full reserved amount: an
        // over-count, never an under-count.
        log.warn("Could not settle cloud-computer time; the sweep will:", error);
      });
      reserved = false;
    }
    const secondsCharged = Math.min(
      Math.max(1, Math.ceil((clock() - startedAt) / 1000)),
      reserveSeconds
    );
    return { value, secondsCharged, secondsRemaining: null };
  } finally {
    if (reserved) {
      // Something threw between reserving and settling; keep the charge.
      log.warn("Cloud-computer reservation left for the sweep:", key);
    }
    await releaseLease(db, leaseKey, sessionId);
  }
}

export type ComputerCommandOutput = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  secondsCharged: number;
  secondsRemaining: number | null;
};

export async function runAgentComputerCommand(
  db: Firestore,
  userId: string,
  input: { command: string; timeoutSeconds?: number },
  deps: AgentComputerDeps = {}
): Promise<ComputerCommandOutput> {
  const command = typeof input.command === "string" ? input.command.trim() : "";
  if (!command) throw new RangeError("A command is required.");
  if (command.length > COMPUTER_MAX_COMMAND_CHARS) {
    throw new RangeError(`Commands are limited to ${COMPUTER_MAX_COMMAND_CHARS} characters.`);
  }
  const result = await withAgentComputer(
    db,
    userId,
    { commandSeconds: input.timeoutSeconds },
    async ({ session, commandSeconds }) => {
      try {
        const output = await session.run(command, { timeoutMs: commandSeconds * 1000 });
        return { ...output, timedOut: false };
      } catch (error) {
        // The provider rejects a command that outlived its timeout.
        return {
          exitCode: null,
          stdout: "",
          stderr: `The command did not finish within ${commandSeconds} seconds and was stopped. (${String((error as Error)?.message ?? "").slice(0, 160)})`,
          timedOut: true,
        };
      }
    },
    deps
  );
  return {
    exitCode: result.value.exitCode,
    stdout: clampText(result.value.stdout),
    stderr: clampText(result.value.stderr),
    timedOut: result.value.timedOut,
    secondsCharged: result.secondsCharged,
    secondsRemaining: result.secondsRemaining,
  };
}

export async function writeAgentComputerFile(
  db: Firestore,
  userId: string,
  input: { path: string; content: string },
  deps: AgentComputerDeps = {}
) {
  const absolutePath = resolveComputerPath(input.path);
  const content = Buffer.from(String(input.content ?? ""), "utf8");
  if (content.byteLength > COMPUTER_MAX_FILE_BYTES) {
    throw new RangeError(
      `Files are limited to ${Math.round(COMPUTER_MAX_FILE_BYTES / 1024 / 1024)} MB.`
    );
  }
  const result = await withAgentComputer(
    db,
    userId,
    { commandSeconds: 15 },
    async ({ session }) => {
      await session.writeFile(absolutePath, content);
      return { path: absolutePath, bytes: content.byteLength };
    },
    deps
  );
  return {
    ...result.value,
    secondsCharged: result.secondsCharged,
    secondsRemaining: result.secondsRemaining,
  };
}

export async function readAgentComputerFile(
  db: Firestore,
  userId: string,
  input: { path: string },
  deps: AgentComputerDeps = {}
) {
  const absolutePath = resolveComputerPath(input.path);
  const result = await withAgentComputer(
    db,
    userId,
    { commandSeconds: 15 },
    async ({ session }) => {
      const buffer = await session.readFile(absolutePath);
      if (!buffer) return { found: false as const, path: absolutePath };
      const truncated = buffer.byteLength > COMPUTER_MAX_FILE_BYTES;
      const text = buffer
        .subarray(0, COMPUTER_MAX_FILE_BYTES)
        .toString("utf8");
      return {
        found: true as const,
        path: absolutePath,
        bytes: buffer.byteLength,
        truncated,
        content: text,
      };
    },
    deps
  );
  const usage = {
    secondsCharged: result.secondsCharged,
    secondsRemaining: result.secondsRemaining,
  };
  if (!result.value.found) return { ...result.value, ...usage };
  return { ...result.value, content: clampText(result.value.content), ...usage };
}

export async function listAgentComputerFiles(
  db: Firestore,
  userId: string,
  input: { path?: string },
  deps: AgentComputerDeps = {}
): Promise<{
  path: string;
  entries: ComputerFileEntry[];
  secondsCharged: number;
  secondsRemaining: number | null;
}> {
  const absolutePath = resolveComputerPath(input.path?.trim() || ".");
  const result = await withAgentComputer(
    db,
    userId,
    { commandSeconds: 15 },
    async ({ session }) => session.list(absolutePath),
    deps
  );
  return {
    path: absolutePath,
    entries: result.value,
    secondsCharged: result.secondsCharged,
    secondsRemaining: result.secondsRemaining,
  };
}

/**
 * Deletes every cloud computer the user has (the shared one and each agent's
 * own, shells and desktops, on every provider) and everything saved on them. Part of the owner's
 * Reset, so it needs no entitlement and no allowance.
 */
export async function resetAgentComputer(
  db: Firestore,
  userId: string,
  deps: AgentComputerDeps = {}
) {
  const env = deps.env ?? process.env;
  const availability = getAgentComputerAvailability(env);
  const homes = await db
    .collection(COLLECTIONS.WORK_COMPUTER_HOMES)
    .where("user_id", "==", userId)
    .get()
    .then((snapshot) => snapshot.docs)
    .catch(() => []);
  const agentIds = new Set<string | null>([null]);
  for (const home of homes) {
    const agentId = home.data()?.agent_id;
    agentIds.add(typeof agentId === "string" && agentId ? agentId : null);
  }

  if (availability.available) {
    const drivers = deps.driver
      ? [deps.driver]
      : enabledProviders("shell", env).flatMap((provider) =>
          provider.createDriver ? [provider.createDriver(env)] : []
        );
    const desktopDrivers = deps.driver
      ? []
      : enabledProviders("desktop", env).flatMap((provider) =>
          provider.createDesktopDriver ? [provider.createDesktopDriver(env)] : []
        );
    for (const driver of [...drivers, ...desktopDrivers]) {
      for (const agentId of agentIds) {
        await driver.destroy({ userId, agentId });
      }
    }
  }
  const leases = db.collection(COLLECTIONS.WORK_AGENT_COMPUTER_LEASES);
  for (const agentId of agentIds) {
    for (const capability of ["shell", "desktop"] as const) {
      await leases
        .doc(computerLeaseKey(userId, agentId, capability))
        .delete()
        .catch(() => undefined);
    }
  }
  for (const home of homes) {
    await home.ref.delete().catch(() => undefined);
  }
  return { deleted: availability.available };
}
