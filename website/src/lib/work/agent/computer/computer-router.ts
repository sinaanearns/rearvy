import type { Firestore } from "firebase-admin/firestore";

import { listPairedDevices } from "../../pairing";
import {
  resolveAgentEntitlement,
  type AgentComputerAccess,
} from "../agent-entitlement";
import { getAgentUsageSummary } from "../agent-usage-ledger";
import {
  COMPUTER_MIN_SESSION_SECONDS,
  getAgentComputerAvailability,
} from "./computer-config";
import { computerAllowanceSeconds } from "./agent-computer";
import { hasFreeProviderCapacity } from "./providers/provider-budget";
import {
  aiAllowanceExhaustedMessage,
  checkChatAiAllowance,
  type AiAllowanceCheck,
} from "./ai-allowance-gate";

/**
 * Which computer should do a piece of work: the cloud one Rearvy hosts, or the
 * user's own PC running Rearvy Desktop.
 *
 * The split is by what the work touches, not by price:
 *   - code, scripts, data crunching, builds: the cloud computer. It is isolated
 *     and holds none of the user's accounts, so it is safe to run anything on.
 *   - the user's own files, installed apps, or logged-in browser: their PC. It
 *     costs Rearvy nothing, and it is the only place those things exist.
 * A PC is never used as a silent fallback for code: that would put an agent's
 * commands on the user's machine because a cloud allowance ran out.
 */
export type ComputerNeed = "code" | "files_and_apps" | "unknown";

/** A desktop that has not checked in for this long is treated as off. */
export const LOCAL_ONLINE_WINDOW_MS = 5 * 60 * 1000;

export type LocalComputerDevice = {
  id: string;
  name: string;
  lastSeenAt: string | null;
  online: boolean;
};

export type LocalComputerStatus = {
  paired: boolean;
  online: boolean;
  devices: LocalComputerDevice[];
};

export type CloudComputerStatus = {
  available: boolean;
  reason: string | null;
  metered: boolean;
  secondsRemaining: number | null;
  resetsAt: string | null;
};

export type ComputerChoice =
  | { target: "cloud"; reason: string }
  | { target: "local"; deviceId: string; deviceName: string; reason: string }
  | {
      target: "none";
      reason: string;
      /** A suggestion the owner must approve; never used automatically. */
      suggestion: { target: "local"; deviceId: string; deviceName: string } | null;
    };

function cloudUsable(cloud: CloudComputerStatus) {
  return (
    cloud.available &&
    (cloud.secondsRemaining === null ||
      cloud.secondsRemaining >= COMPUTER_MIN_SESSION_SECONDS)
  );
}

function bestLocalDevice(local: LocalComputerStatus) {
  return local.devices.find((device) => device.online) ?? null;
}

export function chooseComputer(input: {
  need: ComputerNeed;
  cloud: CloudComputerStatus;
  local: LocalComputerStatus;
}): ComputerChoice {
  const { need, cloud, local } = input;
  const device = bestLocalDevice(local);

  if (need === "files_and_apps") {
    if (device) {
      return {
        target: "local",
        deviceId: device.id,
        deviceName: device.name,
        reason: `This needs your own files or apps, so it runs on ${device.name}.`,
      };
    }
    return {
      target: "none",
      reason: local.paired
        ? "This needs your own files or apps, and your paired PC is offline. Open Rearvy Desktop on it and try again."
        : "This needs your own files or apps. Install Rearvy Desktop on your PC and pair it so your agent can use it.",
      suggestion: null,
    };
  }

  if (cloudUsable(cloud)) {
    return {
      target: "cloud",
      reason:
        need === "code"
          ? "Code runs on your agent's cloud computer, which is isolated from your accounts and files."
          : "Your agent's cloud computer is the safe default.",
    };
  }

  return {
    target: "none",
    reason: cloud.available
      ? "The cloud computer's time is used up for now."
      : (cloud.reason ?? "The cloud computer is not available."),
    suggestion: device
      ? { target: "local", deviceId: device.id, deviceName: device.name }
      : null,
  };
}

export async function getLocalComputerStatus(
  db: Firestore,
  userId: string,
  nowMs = Date.now()
): Promise<LocalComputerStatus> {
  const devices = (await listPairedDevices(db, userId))
    .filter((device) => device.status !== "revoked" && device.local_runtime)
    .map((device) => {
      const seenMs = device.last_seen_at ? Date.parse(device.last_seen_at) : NaN;
      return {
        id: device.id,
        name: device.device_name,
        lastSeenAt: device.last_seen_at,
        online:
          device.status === "active" &&
          Number.isFinite(seenMs) &&
          nowMs - seenMs <= LOCAL_ONLINE_WINDOW_MS,
      } satisfies LocalComputerDevice;
    });
  return {
    paired: devices.length > 0,
    online: devices.some((device) => device.online),
    devices,
  };
}

export type AgentComputerStatus = {
  /** What the account has: one computer shared by all of its agents, or none yet. */
  access: {
    computer: AgentComputerAccess;
    cap: number;
  };
  cloud: CloudComputerStatus;
  local: LocalComputerStatus;
  choices: Record<ComputerNeed, ComputerChoice>;
};

/** What the agent has to work with right now, and where each kind of work goes. */
export async function getAgentComputerStatus(
  db: Firestore,
  userId: string,
  options: {
    env?: Record<string, string | undefined>;
    nowMs?: number;
    aiAllowance?: AiAllowanceCheck;
  } = {}
): Promise<AgentComputerStatus> {
  const nowMs = options.nowMs ?? Date.now();
  const availability = getAgentComputerAvailability(options.env);
  const [entitlement, local] = await Promise.all([
    resolveAgentEntitlement(db, userId),
    getLocalComputerStatus(db, userId, nowMs).catch(
      () => ({ paired: false, online: false, devices: [] }) as LocalComputerStatus
    ),
  ]);

  let cloud: CloudComputerStatus;
  // Agent work may be invite-only, but every account has its one cloud computer.
  if (entitlement.computer === "none") {
    cloud = {
      available: false,
      reason: entitlement.reason,
      metered: false,
      secondsRemaining: null,
      resetsAt: null,
    };
  } else if (!availability.available) {
    cloud = {
      available: false,
      reason: availability.reason,
      metered: true,
      secondsRemaining: null,
      resetsAt: null,
    };
  } else {
    const allowance = {
      ...entitlement.allowance,
      codingSeconds: computerAllowanceSeconds(entitlement),
    };
    const [summary, providerCapacity, ai] = await Promise.all([
      getAgentUsageSummary(db, userId, allowance, {
        now: new Date(nowMs).toISOString(),
      }),
      hasFreeProviderCapacity(db, "shell", COMPUTER_MIN_SESSION_SECONDS, {
        env: options.env,
        now: new Date(nowMs),
      }).catch(() => true),
      (options.aiAllowance ?? checkChatAiAllowance)(userId, db).catch(() => null),
    ]);
    const aiSpent = ai !== null && !ai.allowed;
    cloud = {
      available: !summary.platformCeilingReached && providerCapacity && !aiSpent,
      reason: aiSpent
        ? aiAllowanceExhaustedMessage(ai)
        : summary.platformCeilingReached
          ? "Rearvy's shared free-beta budget for this month is used up."
          : providerCapacity
            ? null
            : "Rearvy's free cloud computers are out of free time this month.",
      metered: true,
      // No per-user computer time: it follows the AI allowance.
      secondsRemaining: null,
      resetsAt: aiSpent && ai.resetAt ? new Date(ai.resetAt).toISOString() : null,
    };
  }

  const choose = (need: ComputerNeed) => chooseComputer({ need, cloud, local });
  return {
    access: {
      computer: entitlement.computer,
      cap: entitlement.computerCap,
    },
    cloud,
    local,
    choices: {
      code: choose("code"),
      files_and_apps: choose("files_and_apps"),
      unknown: choose("unknown"),
    },
  };
}
