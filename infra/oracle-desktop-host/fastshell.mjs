// One long-lived shell inside a desktop container, so a click or a screenshot costs the tool's own time
// instead of a fresh `docker exec` process each time (about half a second on Docker Desktop, still tens
// of milliseconds on Linux). Commands run one at a time, in order.
import { spawn } from "node:child_process";

/** Quotes one argument for bash. */
export function quote(arg) {
  return `'${String(arg).replace(/'/g, `'\\''`)}'`;
}

export const quoteArgv = (argv) => argv.map(quote).join(" ");

export class FastShell {
  /**
   * @param {string} name container name
   * @param {{ spawnImpl?: typeof spawn, command?: string[] }} [options]
   */
  constructor(name, options = {}) {
    this.name = name;
    this.alive = true;
    this.buffer = "";
    this.counter = 0;
    this.pending = null;
    this.queue = Promise.resolve();
    const run = options.spawnImpl ?? spawn;
    const command = options.command ?? ["docker", ["exec", "-i", "-e", "DISPLAY=:99", name, "bash", "--noprofile", "--norc"]];
    this.child = run(command[0], command[1], { stdio: ["pipe", "pipe", "ignore"] });
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk) => this.#onData(chunk));
    const dead = () => {
      this.alive = false;
      this.pending?.reject(new Error("The desktop shell closed."));
      this.pending = null;
    };
    this.child.on("exit", dead);
    this.child.on("error", dead);
  }

  #onData(chunk) {
    this.buffer += chunk;
    const wait = this.pending;
    if (!wait) return;
    const marker = this.buffer.indexOf(wait.marker);
    if (marker === -1) return;
    const after = this.buffer.slice(marker + wait.marker.length);
    const end = after.indexOf("\n");
    if (end === -1) return;
    const out = this.buffer.slice(0, marker);
    const code = Number(after.slice(0, end).trim());
    this.buffer = after.slice(end + 1);
    clearTimeout(wait.timer);
    this.pending = null;
    wait.resolve({ code: Number.isFinite(code) ? code : 1, out: out.replace(/\n$/, "") });
  }

  /**
   * Runs a bash script and resolves with its exit code and output. With `stderr` the script's error output is
   * included (for actions); without it, errors are dropped so binary-safe output stays clean (for screenshots).
   * @returns {Promise<{ code: number, out: string }>}
   */
  run(script, { timeoutMs = 20_000, stderr = true } = {}) {
    const task = this.queue.catch(() => undefined).then(
      () =>
        new Promise((resolve, reject) => {
          if (!this.alive) return reject(new Error("The desktop shell closed."));
          const id = ++this.counter;
          const marker = `\n__RV_END_${id}__ `;
          const timer = setTimeout(() => {
            this.pending = null;
            // A command that hangs would block every later one; drop the shell, a new one starts on demand.
            this.close();
            reject(new Error("The desktop did not answer in time."));
          }, timeoutMs);
          this.buffer = "";
          this.pending = { marker, resolve, reject, timer };
          this.child.stdin.write(`{ ${script}\n} ${stderr ? "2>&1" : "2>/dev/null"}\nprintf '${marker.replace(/\n/g, "\\n")}%d\\n' $?\n`);
        }),
    );
    this.queue = task;
    return task;
  }

  close() {
    this.alive = false;
    try {
      this.child.kill();
    } catch {
      // Already gone.
    }
  }
}
