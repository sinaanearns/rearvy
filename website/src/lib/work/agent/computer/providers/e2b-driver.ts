import type { Sandbox as E2BSandbox } from "e2b";

import {
  COMPUTER_ALLOWED_DOMAINS,
  COMPUTER_MAX_LIST_ENTRIES,
  COMPUTER_WORKDIR,
} from "../computer-config";
import {
  computerNameFor,
  parseFindListing,
  shellQuote,
  type ComputerDriver,
  type ComputerOwner,
  type ComputerSession,
} from "../computer-driver";

type Env = Record<string, string | undefined>;

/** Metadata key that ties an E2B sandbox to one Rearvy owner. */
export const E2B_MACHINE_METADATA_KEY = "rearvy_machine";

/**
 * E2B egress takes exact hostnames, so the wildcard entries of the shared
 * allow-list are expanded to the concrete hosts package managers really use.
 */
export function e2bAllowedHosts(domains: readonly string[] = COMPUTER_ALLOWED_DOMAINS) {
  const hosts = new Set<string>();
  for (const domain of domains) {
    if (!domain.startsWith("*.")) {
      hosts.add(domain);
      continue;
    }
    const base = domain.slice(2);
    if (base === "githubusercontent.com") {
      hosts.add("raw.githubusercontent.com");
      hosts.add("objects.githubusercontent.com");
      // GitHub release downloads (the Rearvy installer) redirect here.
      hosts.add("release-assets.githubusercontent.com");
    } else {
      hosts.add(base);
    }
  }
  return [...hosts];
}

async function loadSdk() {
  return import("e2b");
}

async function findMachineId(
  Sandbox: typeof E2BSandbox,
  name: string,
  apiKey: string
): Promise<string | null> {
  const paginator = Sandbox.list({
    apiKey,
    query: { metadata: { [E2B_MACHINE_METADATA_KEY]: name }, state: ["running", "paused"] },
  });
  const items = await paginator.nextItems();
  return items[0]?.sandboxId ?? null;
}

function toArrayBuffer(content: Buffer): ArrayBuffer {
  const copy = new Uint8Array(content.byteLength);
  copy.set(content);
  return copy.buffer;
}

/**
 * E2B: one Firecracker sandbox per owner, found again by metadata. A stop
 * pauses it, so files survive between calls while nothing runs or bills.
 * Egress is denied by default and only the package hosts are allowed.
 */
export function createE2BDriver(env: Env = process.env): ComputerDriver {
  const apiKey = env.E2B_API_KEY?.trim() ?? "";
  const template = env.E2B_TEMPLATE?.trim() || undefined;

  return {
    async open({ userId, agentId, timeoutMs }: ComputerOwner & { timeoutMs: number }) {
      if (!apiKey) throw new Error("E2B_API_KEY is not set.");
      const { Sandbox, CommandExitError, FileNotFoundError, ALL_TRAFFIC } = await loadSdk();
      const name = computerNameFor({ userId, agentId });

      const existingId = await findMachineId(Sandbox, name, apiKey);
      let sandbox: E2BSandbox;
      if (existingId) {
        sandbox = await Sandbox.connect(existingId, { apiKey, timeoutMs });
      } else {
        const options = {
          apiKey,
          timeoutMs,
          metadata: { [E2B_MACHINE_METADATA_KEY]: name, purpose: "agent-computer" },
          lifecycle: { onTimeout: "pause" as const, autoResume: false },
          network: { allowOut: e2bAllowedHosts(), denyOut: [ALL_TRAFFIC] },
        };
        sandbox = template
          ? await Sandbox.create(template, options)
          : await Sandbox.create(options);
        try {
          await sandbox.commands.run(
            `sudo mkdir -p ${shellQuote(COMPUTER_WORKDIR)} && sudo chown "$(id -u):$(id -g)" ${shellQuote(COMPUTER_WORKDIR)}`,
            { timeoutMs: 30_000 }
          );
        } catch (error) {
          await sandbox.kill().catch(() => undefined);
          throw error;
        }
      }

      const session: ComputerSession = {
        async run(command, options) {
          try {
            const result = await sandbox.commands.run(command, {
              cwd: COMPUTER_WORKDIR,
              timeoutMs: options.timeoutMs,
            });
            return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
          } catch (error) {
            // A non-zero exit is a normal result, not a failure of the machine.
            if (error instanceof CommandExitError) {
              return { exitCode: error.exitCode, stdout: error.stdout, stderr: error.stderr };
            }
            throw error;
          }
        },
        async writeFile(absolutePath, content) {
          await sandbox.files.write(absolutePath, toArrayBuffer(content));
        },
        async readFile(absolutePath) {
          try {
            const bytes = await sandbox.files.read(absolutePath, { format: "bytes" });
            return Buffer.from(bytes);
          } catch (error) {
            if (error instanceof FileNotFoundError) return null;
            throw error;
          }
        },
        async list(absoluteDirectory) {
          const result = await sandbox.commands.run(
            `find ${shellQuote(absoluteDirectory)} -mindepth 1 -maxdepth 1 -printf '%y\\t%s\\t%f\\n' 2>/dev/null | head -n ${COMPUTER_MAX_LIST_ENTRIES}`,
            { timeoutMs: 30_000 }
          );
          return parseFindListing(result.stdout);
        },
        async stop() {
          await sandbox.pause();
        },
      };
      return session;
    },

    async destroy({ userId, agentId }) {
      if (!apiKey) return;
      const { Sandbox } = await loadSdk();
      const name = computerNameFor({ userId, agentId });
      // Kill every match, so a duplicate from a racing first open is not left behind.
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const id = await findMachineId(Sandbox, name, apiKey);
        if (!id) return;
        await Sandbox.kill(id, { apiKey });
      }
    },
  };
}
