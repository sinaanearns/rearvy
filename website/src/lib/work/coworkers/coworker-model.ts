import {
  SLAVE_AI_PROVIDER_LIMIT,
  SLAVE_AI_PROVIDERS,
  type SlaveAiProvider,
} from "./coworker-ai";
import { BUILT_IN_ABILITY_IDS } from "../abilities";

/**
 * A named worker on the owner's roster.
 *
 * A worker is a standing role (a name, a title, what it is for) plus the
 * abilities it may use and the computer it prefers. It does not carry its own
 * model, memory or permissions engine: every task it takes becomes a mission,
 * so plans, leases, approvals, receipts, ceilings and kill switches are the
 * mission engine's, unchanged.
 */
export type Coworker = {
  id: string;
  user_id: string;
  tenant_id: string;
  version: number;
  name: string;
  /** Short job title shown beside the name, such as "Researcher". */
  title: string;
  /** Standing instructions for the role. Never widens what the worker may do. */
  role: string;
  /** Seeds the generated avatar so a worker keeps its look across renames. */
  avatar_seed: string;
  /** Ability ids this worker may use; null means every ability the owner has. */
  ability_ids: string[] | null;
  /** Where code and file work runs when the work could go either way. */
  computer: CoworkerComputer;
  is_default: boolean;
  pinned_at: string | null;
  hidden_at: string | null;
  created_at: string;
  updated_at: string;
  /** Additive fields: older workers read as active, first-generation workers. */
  retired_at?: string | null;
  retirement_reason?: string | null;
  parent_ids?: string[];
  generation?: number;
  quality_ids?: string[];
  /** Preferred AI providers in order; empty or absent means automatic. */
  ai_providers?: SlaveAiProvider[];
};

export type CoworkerComputer = "auto" | "cloud" | "pc";

export const COWORKER_COMPUTERS: readonly CoworkerComputer[] = [
  "auto",
  "cloud",
  "pc",
];

/** The most workers one account may keep. */
export const COWORKER_LIMIT = 12;
/** Bounded history scan; reaching the ceiling refuses creation rather than hiding records. */
export const COWORKER_HISTORY_LIMIT = 200;

export const COWORKER_NAME_MAX = 60;
export const COWORKER_TITLE_MAX = 80;
export const COWORKER_ROLE_MAX = 2_000;

export class CoworkerValidationError extends Error {
  constructor(message: string, readonly status = 422) {
    super(message);
    this.name = "CoworkerValidationError";
  }
}

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const SINGLE_LINE_CONTROL = /[\u0000-\u001f\u007f]/;

function requireString(value: unknown, field: string) {
  if (typeof value !== "string") {
    throw new CoworkerValidationError(`${field} must be text.`);
  }
  return value;
}

export function normalizeCoworkerName(value: unknown) {
  const name = requireString(value, "Name").trim().replace(/\s+/g, " ");
  if (!name || name.length > COWORKER_NAME_MAX || SINGLE_LINE_CONTROL.test(name)) {
    throw new CoworkerValidationError(
      `Name must be 1 to ${COWORKER_NAME_MAX} characters.`
    );
  }
  return name;
}

export function normalizeCoworkerTitle(value: unknown) {
  if (value === undefined || value === null) return "";
  const title = requireString(value, "Title").trim().replace(/\s+/g, " ");
  if (title.length > COWORKER_TITLE_MAX || SINGLE_LINE_CONTROL.test(title)) {
    throw new CoworkerValidationError(
      `Title must be at most ${COWORKER_TITLE_MAX} characters.`
    );
  }
  return title;
}

export function normalizeCoworkerRole(value: unknown) {
  if (value === undefined || value === null) return "";
  const role = requireString(value, "Role").replace(/\r\n/g, "\n").trim();
  if (role.length > COWORKER_ROLE_MAX || CONTROL_CHARACTERS.test(role)) {
    throw new CoworkerValidationError(
      `Role must be at most ${COWORKER_ROLE_MAX} characters.`
    );
  }
  return role;
}

export function normalizeCoworkerAbilities(value: unknown): string[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value)) {
    throw new CoworkerValidationError("Abilities must be a list or null.");
  }
  const known = new Set(BUILT_IN_ABILITY_IDS);
  const unique = Array.from(
    new Set(
      value.map((entry) => {
        if (typeof entry !== "string" || !known.has(entry)) {
          throw new CoworkerValidationError(
            `Unknown ability '${String(entry).slice(0, 60)}'.`
          );
        }
        return entry;
      })
    )
  );
  return unique;
}

export function normalizeCoworkerComputer(value: unknown): CoworkerComputer {
  if (value === undefined || value === null) return "auto";
  if (!COWORKER_COMPUTERS.includes(value as CoworkerComputer)) {
    throw new CoworkerValidationError("Computer must be auto, cloud or pc.");
  }
  return value as CoworkerComputer;
}

export function normalizeCoworkerAiProviders(value: unknown): SlaveAiProvider[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > SLAVE_AI_PROVIDER_LIMIT) {
    throw new CoworkerValidationError(
      `AI providers must be a list of at most ${SLAVE_AI_PROVIDER_LIMIT}.`
    );
  }
  return Array.from(
    new Set(
      value.map((entry) => {
        if (!SLAVE_AI_PROVIDERS.includes(entry as SlaveAiProvider)) {
          throw new CoworkerValidationError(
            `Unknown AI provider '${String(entry).slice(0, 40)}'.`
          );
        }
        return entry as SlaveAiProvider;
      })
    )
  );
}

export type CoworkerFields = {
  ai_providers?: SlaveAiProvider[];
  name: string;
  title: string;
  role: string;
  ability_ids: string[] | null;
  computer: CoworkerComputer;
};

/** Validates the editable fields of a worker from untrusted input. */
export function normalizeCoworkerFields(input: Record<string, unknown>): CoworkerFields {
  return {
    name: normalizeCoworkerName(input.name),
    title: normalizeCoworkerTitle(input.title),
    role: normalizeCoworkerRole(input.role),
    ability_ids: normalizeCoworkerAbilities(input.abilityIds),
    computer: normalizeCoworkerComputer(input.computer),
    ai_providers: normalizeCoworkerAiProviders(input.aiProviders),
  };
}

/** Merges a partial edit over a worker, validating only what was sent. */
export function applyCoworkerPatch(
  current: Pick<Coworker, keyof CoworkerFields>,
  patch: Record<string, unknown>
): CoworkerFields {
  return {
    name: "name" in patch ? normalizeCoworkerName(patch.name) : current.name,
    title: "title" in patch ? normalizeCoworkerTitle(patch.title) : current.title,
    role: "role" in patch ? normalizeCoworkerRole(patch.role) : current.role,
    ability_ids:
      "abilityIds" in patch
        ? normalizeCoworkerAbilities(patch.abilityIds)
        : current.ability_ids,
    computer:
      "computer" in patch
        ? normalizeCoworkerComputer(patch.computer)
        : current.computer,
    ai_providers:
      "aiProviders" in patch
        ? normalizeCoworkerAiProviders(patch.aiProviders)
        : (current.ai_providers ?? []),
  };
}

/** A stable seed so the same worker always draws the same avatar. */
export function newAvatarSeed(id: string) {
  return id.replace(/[^A-Za-z0-9]/g, "").slice(0, 16) || "worker";
}
