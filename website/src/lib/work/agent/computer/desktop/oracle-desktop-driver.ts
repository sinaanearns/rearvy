import {
  parseFindListing,
  type ComputerDriver,
  type ComputerSession,
} from "../computer-driver";
import {
  createOracleHostClient,
  oracleComputerNameFor,
  type OracleHostClient,
} from "../providers/oracle-host-client";
import {
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  validateDesktopAction,
  type DesktopDriver,
  type DesktopSession,
} from "./desktop-driver";

type Env = Record<string, string | undefined>;
type Options = { client?: OracleHostClient };

/**
 * The agent's desktop on the Rearvy desktop host: a private Linux container with a screen, a browser and office
 * apps. It is the same container the shell computer uses, so a file downloaded in the browser is at once visible
 * to `computerRun` and `computerListFiles`.
 *
 * Unlike a paid cloud VM, nothing here bills by the minute, and stopping a container would close the windows the
 * agent is working in. So a step ends without stopping it; the host stops containers that sit idle.
 */
export function createOracleDesktopDriver(env: Env = process.env, options: Options = {}): DesktopDriver {
  const client = options.client ?? createOracleHostClient(env);
  return {
    async open({ userId }) {
      const name = oracleComputerNameFor(userId);
      await client.start(name);
      const screen = { width: DESKTOP_WIDTH, height: DESKTOP_HEIGHT };
      const session: DesktopSession = {
        width: screen.width,
        height: screen.height,
        async act(raw) {
          await client.act(name, validateDesktopAction(raw, screen));
        },
        screenshot: () => client.screenshot(name),
        dom: (op) => client.dom(name, op),
        exec: (command, timeoutSeconds) => client.exec(name, command, timeoutSeconds),
        async os() {
          const result = await client.exec(name, ". /etc/os-release 2>/dev/null; echo \"${PRETTY_NAME:-Linux}, $(uname -m)\"", 10);
          return result.stdout.trim().split(/\r?\n/)[0] || "Linux";
        },
        async stop() {
          // Left running on purpose; see above.
        },
      };
      return session;
    },
    destroy: ({ userId }) => client.destroy(oracleComputerNameFor(userId)),
  };
}

/** The shell computer on the same host: commands and the workspace files of the owner's desktop container. */
export function createOracleShellDriver(env: Env = process.env, options: Options = {}): ComputerDriver {
  const client = options.client ?? createOracleHostClient(env);
  return {
    async open({ userId }) {
      const name = oracleComputerNameFor(userId);
      await client.start(name);
      const session: ComputerSession = {
        async run(command, { timeoutMs }) {
          const result = await client.exec(name, command, Math.max(1, Math.ceil(timeoutMs / 1000)));
          return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
        },
        writeFile: (absolutePath, content) => client.putFile(name, absolutePath, content),
        readFile: (absolutePath) => client.getFile(name, absolutePath),
        async list(absoluteDirectory) {
          return parseFindListing(await client.list(name, absoluteDirectory));
        },
        async stop() {
          // The container is shared with the desktop and is stopped by the host when idle.
        },
      };
      return session;
    },
    destroy: ({ userId }) => client.destroy(oracleComputerNameFor(userId)),
  };
}
