import { randomUUID } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import type { WorkMission } from "@/lib/firebase/schema";
import {
  claimAgentReply,
  saveAgentReply,
  saveAgentUserMessage,
} from "../agent/agent-conversation";
import {
  createWorkMission,
  deleteWorkMission,
  setWorkMissionAutopilot,
} from "../mission-store";
import { CoworkerValidationError, type Coworker } from "./coworker-model";
import {
  buildCoworkerMissionInput,
  type CoworkerStartMode,
} from "./coworker-start";
import { getCoworker } from "./coworker-store";
import { explicitlyRequestsWorkerSchedule } from "./coworker-scheduling";

const INSTRUCTION_MIN = 3;
const MIN_OBJECTIVE = 20;
const CONTINUE_SUFFIX = " Keep working on this on your own until I stop you.";

export type StartCoworkerWorkInput = {
  instruction?: unknown;
  mode?: unknown;
  intervalMinutes?: unknown;
  modelCostLimitCents?: unknown;
  externalSpendLimitCents?: unknown;
  timezone?: unknown;
  /** The owner's consent that a continuous worker runs until they stop it. */
  acknowledgeContinuous?: unknown;
  /** `ask` (default) or `full`: whether routine work runs without asking. */
  accessLevel?: unknown;
  /** The owner's consent that, with full access, only critical actions ask. */
  acknowledgeFullAccess?: unknown;
  /** Client-generated id so a retried request does not start a second task. */
  clientId?: unknown;
};

export type StartCoworkerWorkResult = {
  coworker: Coworker;
  mission: WorkMission;
  /** False for a manual task, which waits for the owner to review a plan. */
  started: boolean;
};

function parseMode(value: unknown): CoworkerStartMode {
  if (value === undefined || value === null) return "continuous";
  if (value === "continuous" || value === "interval" || value === "manual") return value;
  throw new CoworkerValidationError("Mode must be continuous, interval or manual.");
}

function centsField(value: unknown, field: string, fallback: number, max: number) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > max) {
    throw new CoworkerValidationError(`${field} must be a whole number of cents from 0 to ${max}.`);
  }
  return value;
}

function validTimezone(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return value.trim();
  } catch {
    return "UTC";
  }
}

/**
 * Hands a worker a piece of work.
 *
 * This is the one place a roster worker turns an instruction into running work,
 * and it does so only by creating a mission and authorizing it through the same
 * store functions the task form uses: entitlement, the open-task cap, the
 * schedule cap and the autopilot consent record all apply unchanged. Nothing
 * here can start work those gates would refuse, and a refusal leaves no
 * half-created task behind.
 */
export async function startCoworkerWork(
  db: Firestore,
  userId: string,
  coworkerId: string,
  input: StartCoworkerWorkInput
): Promise<StartCoworkerWorkResult> {
  const coworker = await getCoworker(db, userId, coworkerId);
  if (!coworker) throw new CoworkerValidationError("Not found.", 404);
  if (coworker.retired_at) throw new CoworkerValidationError("This worker is retired.", 409);

  if (typeof input.instruction !== "string") {
    throw new CoworkerValidationError("Tell it what to do.");
  }
  const instruction = input.instruction.trim();
  if (instruction.length < INSTRUCTION_MIN) {
    throw new CoworkerValidationError(
      `Instructions must contain at least ${INSTRUCTION_MIN} characters.`
    );
  }

  const mode = parseMode(input.mode);
  if (mode === "interval" && !explicitlyRequestsWorkerSchedule(instruction)) {
    throw new CoworkerValidationError("Scheduled work starts only when you explicitly ask to schedule or repeat it.");
  }
  if (mode === "continuous" && input.acknowledgeContinuous !== true) {
    throw new CoworkerValidationError(
      "Confirm that it may keep working until you stop it."
    );
  }
  if (
    input.accessLevel !== undefined &&
    input.accessLevel !== null &&
    input.accessLevel !== "ask" &&
    input.accessLevel !== "full"
  ) {
    throw new CoworkerValidationError("Access must be ask or full.");
  }
  const accessLevel: "ask" | "full" = input.accessLevel === "full" ? "full" : "ask";
  if (accessLevel === "full") {
    if (mode === "manual") {
      throw new CoworkerValidationError(
        "Full access is for work that runs on its own. Choose keep working or a schedule, not a one-off draft."
      );
    }
    if (input.acknowledgeFullAccess !== true) {
      throw new CoworkerValidationError(
        "Confirm full access: routine work will run without asking, and only critical actions will."
      );
    }
  }
  const objective =
    mode === "continuous" && instruction.length < MIN_OBJECTIVE
      ? `${instruction}${CONTINUE_SUFFIX}`
      : instruction;

  const request = {
    instruction: objective,
    titleSource: instruction,
    accessLevel,
    mode,
    timezone: validTimezone(input.timezone),
    intervalMinutes:
      typeof input.intervalMinutes === "number" ? input.intervalMinutes : undefined,
    // A continuous worker has no ceiling unless its owner names one; a bounded
    // one keeps the familiar $5 default.
    modelCostLimitCents: centsField(
      input.modelCostLimitCents,
      "Model ceiling",
      mode === "continuous" ? 0 : 500,
      1_000_000
    ),
    externalSpendLimitCents: centsField(
      input.externalSpendLimitCents,
      "Spending cap",
      0,
      100_000_000
    ),
  };

  const mission = await createWorkMission(
    db,
    userId,
    buildCoworkerMissionInput(coworker, request),
    { tenantId: userId, coworkerId: coworker.id }
  );

  // Record what was asked in the worker's conversation, tied to the new task.
  const clientId = typeof input.clientId === "string" ? input.clientId : randomUUID();
  const message = await saveAgentUserMessage(db, userId, {
    clientId,
    text: instruction,
    mission,
    coworkerId: coworker.id,
  }).catch(() => null);

  if (mode === "manual") {
    await acknowledge(db, userId, message, manualNote(coworker));
    return { coworker, mission, started: false };
  }

  let authorized: WorkMission;
  try {
    const result = await setWorkMissionAutopilot(db, userId, mission.id, {
      action: "authorize",
      expectedVersion: mission.version,
      acknowledgedModelCostLimitCents: mission.budget.model_cost_limit_cents,
      acknowledgedExternalSpendLimitCents: mission.budget.external_spend_limit_cents,
      acknowledgedFullAccess: accessLevel === "full" ? true : undefined,
    });
    if (!result) throw new CoworkerValidationError("The task could not be started.", 409);
    authorized = result;
  } catch (error) {
    // A refused start (entitlement, allowance, schedule cap) must not leave a
    // draft task cluttering the roster.
    await deleteWorkMission(db, userId, mission.id).catch(() => undefined);
    throw error;
  }

  await acknowledge(db, userId, message, startedNote(coworker, mode, accessLevel));
  return { coworker, mission: authorized, started: true };
}

function startedNote(
  coworker: Coworker,
  mode: CoworkerStartMode,
  accessLevel: "ask" | "full"
) {
  if (accessLevel === "full") {
    return `${coworker.name} is on it with full access. ${
      mode === "continuous"
        ? "It will keep working on its own until you stop it"
        : "It will check in on a schedule"
    }, and it will just do the routine work. It only stops to ask you about the critical things: sending messages or posts, spending money, deleting data, and system changes. It never uses passwords or credentials.`;
  }
  return mode === "continuous"
    ? `${coworker.name} is on it. It will keep working on its own until you stop it. Reading and drafting happen automatically; anything that writes, sends, publishes, or spends waits for your exact approval.`
    : `${coworker.name} is on it and will check in on a schedule. Anything that writes, sends, publishes, or spends waits for your exact approval.`;
}

function manualNote(coworker: Coworker) {
  return `Saved as a draft task for ${coworker.name}. Generate its plan, review it, and approve it to start.`;
}

/** A fixed, truthful note in the conversation. Best effort: starting already succeeded. */
async function acknowledge(
  db: Firestore,
  userId: string,
  message: Awaited<ReturnType<typeof saveAgentUserMessage>> | null,
  text: string
) {
  if (!message) return;
  try {
    const claim = await claimAgentReply(db, userId, message.id);
    if (claim.state === "claimed") {
      await saveAgentReply(db, userId, message, claim.token, text);
    }
  } catch {
    // The task is running; a missing acknowledgement is only cosmetic.
  }
}
