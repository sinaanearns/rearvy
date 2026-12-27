import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { apiAnythingPackageDir, childEnv, lastJsonLine, runNodeChild } from "./child";
import { webApiCallResultSchema, type WebApiCallResult, type WebApiSite } from "./spec";

/**
 * A browserless call (API Anything's tier 1: the stored request, filled and
 * sent with Node's fetch) in a private home built from the owner's stored
 * state, so it can run on the hosted backend for chat, Maria and workers.
 *
 * Only `dist/execute.js` is loaded: it needs no browser to answer at tier 1
 * and leaves out the package's MCP server. Tier 1 also means no browser
 * repair, so a call that needs one comes back classified for the desktop.
 */

const CALL_SCRIPT = `
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
const { call } = await import(input.executeUrl);
const result = await call(input.site, input.op, input.args, {
  maxTier: 1,
  allowWrites: false,
  timeoutMs: input.timeoutMs,
});
process.stdout.write(JSON.stringify(result) + "\\n");
`;

export type CloudCallInput = {
  site: string;
  op: string;
  args: Record<string, unknown>;
  /** The owner's learned spec, when they have one; the bundled spec applies otherwise. */
  learnedSpec: WebApiSite | null;
  /** The site's decrypted session file, when the owner signed in. */
  sessionText: string | null;
  timeoutMs?: number;
};

export type CloudCallOutput = {
  result: WebApiCallResult;
  /** The session file after the call, when the site set or refreshed cookies. */
  sessionText: string | null;
  /** A spec the call repaired without a browser (API Anything's rescan heal). */
  healedSpec: unknown | null;
};

export async function cloudCallWebApi(input: CloudCallInput): Promise<CloudCallOutput> {
  const timeoutMs = input.timeoutMs ?? 20_000;
  const home = await mkdtemp(path.join(os.tmpdir(), "rearvy-webapi-"));
  const specFile = path.join(home, "sites", `${input.site}.json`);
  const sessionFile = path.join(home, "sessions", `${input.site}.json`);
  try {
    await mkdir(path.dirname(specFile), { recursive: true, mode: 0o700 });
    await mkdir(path.dirname(sessionFile), { recursive: true, mode: 0o700 });
    const specText = input.learnedSpec ? JSON.stringify(input.learnedSpec, null, 2) : null;
    if (specText) await writeFile(specFile, specText, { mode: 0o600 });
    if (input.sessionText) await writeFile(sessionFile, input.sessionText, { mode: 0o600 });

    const executeUrl = pathToFileURL(path.join(apiAnythingPackageDir(), "dist", "execute.js")).href;
    const run = await runNodeChild({
      args: ["--input-type=module", "--no-warnings", "-e", CALL_SCRIPT],
      env: childEnv(home),
      stdin: JSON.stringify({ executeUrl, site: input.site, op: input.op, args: input.args, timeoutMs }),
      // The call's own timeout, plus Node's start-up.
      timeoutMs: timeoutMs + 10_000,
    });

    const parsed = webApiCallResultSchema.safeParse(lastJsonLine(run.stdout));
    const result: WebApiCallResult = parsed.success
      ? parsed.data
      : {
          ok: false,
          class: "error",
          reason: run.timedOut
            ? "The call took too long."
            : run.overflow
              ? "The site's answer was too large."
              : `The call could not run (${run.stderr.trim().split(/\r?\n/).pop() || `exit ${run.code}`}).`,
        };

    const sessionAfter = await readFile(sessionFile, "utf8").catch(() => null);
    const specAfter = await readFile(specFile, "utf8").catch(() => null);
    let healedSpec: unknown | null = null;
    if (specAfter && specAfter !== specText) {
      try {
        healedSpec = JSON.parse(specAfter);
      } catch {
        healedSpec = null;
      }
    }
    return {
      result,
      sessionText: sessionAfter && sessionAfter !== input.sessionText ? sessionAfter : null,
      healedSpec,
    };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
