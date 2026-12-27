import { createHash } from "node:crypto";

import {
  COMPUTER_ALLOWED_DOMAINS,
  COMPUTER_DENIED_SUBNETS,
  COMPUTER_MAX_LIST_ENTRIES,
  COMPUTER_VCPUS,
} from "./computer-config";

/**
 * The seam between the agent computer and the machine behind it. The service
 * only ever talks to these two interfaces, so tests run against a fake and the
 * provider can change without touching metering or safety.
 */
export type ComputerCommandResult = {
  exitCode: number | null;
  stdout: string;
  stderr: string;
};

export type ComputerFileEntry = {
  name: string;
  type: "file" | "directory";
  sizeBytes: number | null;
};

export interface ComputerSession {
  run(
    command: string,
    options: { timeoutMs: number }
  ): Promise<ComputerCommandResult>;
  writeFile(absolutePath: string, content: Buffer): Promise<void>;
  /** Null when the file does not exist. */
  readFile(absolutePath: string): Promise<Buffer | null>;
  list(absoluteDirectory: string): Promise<ComputerFileEntry[]>;
  /** Stops the machine so nothing keeps running (and billing) after the call. */
  stop(): Promise<void>;
}

export type ComputerOwner = {
  userId: string;
  /**
   * The agent that owns its own machine on a paid account. Null or absent is
   * the user's single shared computer, which keeps its pre-existing name.
   */
  agentId?: string | null;
};

export interface ComputerDriver {
  /** Resumes the owner's saved computer, or creates it on first use. */
  open(input: ComputerOwner & { timeoutMs: number }): Promise<ComputerSession>;
  /** Deletes the owner's computer and its saved files. */
  destroy(input: ComputerOwner): Promise<void>;
}

/** Stable, non-reversible machine name for one user. */
export function computerNameForUser(userId: string) {
  return `rearvy-agent-${createHash("sha256").update(userId, "utf8").digest("hex").slice(0, 32)}`;
}

/**
 * Stable machine name for one owner. The user's shared computer keeps the
 * name it always had, so machines created before per-agent computers survive.
 */
export function computerNameFor(owner: ComputerOwner) {
  const agentId = owner.agentId?.trim();
  if (!agentId) return computerNameForUser(owner.userId);
  const digest = createHash("sha256")
    .update(`${owner.userId}:agent:${agentId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `rearvy-agent-${digest}`;
}

export function shellQuote(value: string) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** `find` prints one tab-separated line per entry; parse it defensively. */
export function parseFindListing(output: string): ComputerFileEntry[] {
  const entries: ComputerFileEntry[] = [];
  for (const line of output.split("\n")) {
    if (!line.trim()) continue;
    const [kind, size, ...nameParts] = line.split("\t");
    const name = nameParts.join("\t");
    if (!name || (kind !== "f" && kind !== "d")) continue;
    const parsedSize = Number(size);
    entries.push({
      name,
      type: kind === "d" ? "directory" : "file",
      sizeBytes: kind === "f" && Number.isFinite(parsedSize) ? parsedSize : null,
    });
    if (entries.length >= COMPUTER_MAX_LIST_ENTRIES) break;
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Vercel Sandbox: a Firecracker microVM per user, kept as a named persistent
 * sandbox so files survive between calls while nothing runs in between.
 */
export function createVercelSandboxDriver(): ComputerDriver {
  return {
    async open({ userId, agentId, timeoutMs }) {
      const { Sandbox } = await import("@vercel/sandbox");
      const networkPolicy = {
        allow: [...COMPUTER_ALLOWED_DOMAINS],
        subnets: { deny: [...COMPUTER_DENIED_SUBNETS] },
      };
      const sandbox = await Sandbox.getOrCreate({
        name: computerNameFor({ userId, agentId }),
        persistent: true,
        resources: { vcpus: COMPUTER_VCPUS },
        timeout: timeoutMs,
        resume: true,
        tags: { purpose: "agent-computer" },
        networkPolicy,
      });
      // Creation options only apply the first time. Re-assert the policy on every
      // open so a machine made under an older list cannot keep wider access, and
      // refuse to hand out a machine whose policy could not be confirmed.
      try {
        await sandbox.update({ networkPolicy });
      } catch (error) {
        await sandbox.stop().catch(() => undefined);
        throw error;
      }

      const session: ComputerSession = {
        async run(command, options) {
          const finished = await sandbox.runCommand("bash", ["-c", command], {
            timeoutMs: options.timeoutMs,
          });
          const [stdout, stderr] = await Promise.all([
            finished.stdout(),
            finished.stderr(),
          ]);
          return { exitCode: finished.exitCode, stdout, stderr };
        },
        async writeFile(absolutePath, content) {
          await sandbox.writeFiles([{ path: absolutePath, content }]);
        },
        async readFile(absolutePath) {
          return sandbox.readFileToBuffer({ path: absolutePath });
        },
        async list(absoluteDirectory) {
          const finished = await sandbox.runCommand("bash", [
            "-c",
            `find ${shellQuote(absoluteDirectory)} -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n' 2>/dev/null | head -n ${COMPUTER_MAX_LIST_ENTRIES}`,
          ]);
          return parseFindListing(await finished.stdout());
        },
        async stop() {
          await sandbox.stop();
        },
      };
      return session;
    },

    async destroy({ userId, agentId }) {
      const { Sandbox } = await import("@vercel/sandbox");
      try {
        const sandbox = await Sandbox.get({
          name: computerNameFor({ userId, agentId }),
          resume: false,
        });
        await sandbox.delete({ deleteOrphanSnapshots: true });
      } catch (error) {
        // A computer that never existed is already gone.
        if (/not[_ ]found|404/i.test(String((error as Error)?.message ?? error))) {
          return;
        }
        throw error;
      }
    },
  };
}
