import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";

import { FastShell, quote, quoteArgv } from "../fastshell.mjs";

// A local bash stands in for `docker exec -i ... bash`.
const local = () => new FastShell("t", { spawnImpl: spawn, command: ["bash", ["--noprofile", "--norc"]] });

test("arguments are quoted so they can never become commands", () => {
  assert.equal(quote("a b"), "'a b'");
  assert.equal(quote("it's"), `'it'\\''s'`);
  assert.equal(quoteArgv(["echo", "x; rm -rf /"]), "'echo' 'x; rm -rf /'");
});

test("commands run in order and report their exit code and output", async () => {
  const shell = local();
  try {
    assert.deepEqual(await shell.run("echo one"), { code: 0, out: "one" });
    assert.deepEqual(await shell.run("echo two; exit_code() { return 3; }; exit_code"), { code: 3, out: "two" });
    const results = await Promise.all([shell.run("echo a"), shell.run("echo b"), shell.run("echo c")]);
    assert.deepEqual(results.map((r) => r.out), ["a", "b", "c"]);
  } finally {
    shell.close();
  }
});

test("text with quotes and a hostile argument stays text", async () => {
  const shell = local();
  try {
    const hostile = `$(echo pwned); echo 'x' "y"`;
    assert.equal((await shell.run(`printf %s ${quote(hostile)}`)).out, hostile);
  } finally {
    shell.close();
  }
});

test("large output and no-stderr mode", async () => {
  const shell = local();
  try {
    const big = await shell.run("head -c 300000 /dev/zero | base64 -w0", { stderr: false });
    assert.ok(big.out.length > 390_000);
    const quiet = await shell.run("echo hi; echo oops >&2", { stderr: false });
    assert.equal(quiet.out, "hi");
  } finally {
    shell.close();
  }
});

test("a hung command times out and the shell is replaced, not left blocking", async () => {
  const shell = local();
  await assert.rejects(() => shell.run("sleep 5", { timeoutMs: 150 }), /did not answer/);
  assert.equal(shell.alive, false);
  await assert.rejects(() => shell.run("echo again"), /closed/);
});
