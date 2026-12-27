"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

const { createWindowsVm } = require("./windows-vm.cjs");

const GIB = 1024 ** 3;
const GOOD = { platform: "win32", totalMemory: () => 12 * GIB, freeDisk: () => 100 * GIB, dockerDesktopPath: () => "C:\\Docker.exe" };

/** A pretend docker. `respond(args)` returns a partial result, or undefined for "that failed". */
function fakeDocker(respond) {
  const calls = [];
  const run = async (command, args) => {
    calls.push([command, ...args]);
    const result = respond(args, command);
    return result === undefined ? { ok: false, code: 1, stdout: "", stderr: "failed" } : { ok: true, code: 0, stdout: "", stderr: "", ...result };
  };
  return { run, calls };
}

const dockerUp = (args) => (args[0] === "version" ? { stdout: "29.8.2\n" } : args.includes("/dev/kvm") ? {} : undefined);

test("a PC with Docker and no Windows yet is ready to create one", async () => {
  const { run } = fakeDocker(dockerUp);
  const result = await createWindowsVm({ run, ...GOOD }).preflight();
  assert.equal(result.ok, true);
  assert.equal(result.next, "create");
  assert.deepEqual(result.checks.map((check) => check.id), ["windows", "memory", "docker", "disk", "virtualization"]);
});

test("Docker not installed asks to install it; installed but off asks to start it", async () => {
  const missing = await createWindowsVm({ run: fakeDocker(() => undefined).run, ...GOOD, dockerDesktopPath: () => null }).preflight();
  assert.equal(missing.next, "install-docker");
  assert.match(missing.checks.find((check) => check.id === "docker").detail, /not installed/);

  const stopped = await createWindowsVm({ run: fakeDocker(() => undefined).run, ...GOOD }).preflight();
  assert.equal(stopped.next, "start-docker");
  assert.match(stopped.checks.find((check) => check.id === "docker").detail, /not running/);
});

test("a Windows computer set up before skips the disk-space check and just starts", async () => {
  const { run } = fakeDocker((args) => {
    if (args[0] === "volume" && args[2] === "rearvy-win-test") return {};
    return dockerUp(args);
  });
  const result = await createWindowsVm({ run, ...GOOD, freeDisk: () => 38 * GIB }).preflight();
  assert.equal(result.ok, true);
  assert.equal(result.installedBefore, true);
  assert.equal(result.next, "start");
});

test("not enough disk for a first install is a fix, not a silent failure", async () => {
  const { run } = fakeDocker(dockerUp);
  const result = await createWindowsVm({ run, ...GOOD, freeDisk: () => 38 * GIB }).preflight();
  assert.equal(result.next, "fix");
  assert.equal(result.checks.find((check) => check.id === "disk").ok, false);
});

test("status separates docker-missing, docker-stopped, not-installed, stopped, starting and ready", async () => {
  const status = (respond, overrides) => createWindowsVm({ run: fakeDocker(respond).run, ...GOOD, ...overrides }).status();
  assert.equal((await status(() => undefined, { dockerDesktopPath: () => null })).state, "docker-missing");
  assert.equal((await status(() => undefined)).state, "docker-stopped");
  assert.equal((await status(dockerUp)).state, "not-installed");
  const withContainer = (state, up) => (args) => {
    if (args[0] === "inspect" && args[args.length - 1] === "rearvy-windows") return { stdout: `${state}|rearvy-windows\n` };
    if (args[0] === "exec") return up ? {} : undefined;
    return dockerUp(args);
  };
  assert.equal((await status(withContainer("exited", false))).state, "stopped");
  assert.equal((await status(withContainer("running", false))).state, "starting");
  assert.equal((await status(withContainer("running", true))).state, "ready");
});

test("the first start creates the container with the screen bound to this PC only", async () => {
  const { run, calls } = fakeDocker(dockerUp);
  await createWindowsVm({ run, ...GOOD }).start();
  const create = calls.find((call) => call.includes("-d"));
  assert.ok(create.includes("127.0.0.1:5900:5900"));
  assert.ok(create.includes("127.0.0.1:8006:8006"));
  assert.ok(create.includes("CPU_MODEL=Skylake-Client-v4"));
  assert.ok(create.includes("rearvy-windows:/storage"));
});

test("an earlier Windows computer is adopted: its disk is kept and only the shell is replaced", async () => {
  const { run, calls } = fakeDocker((args) => {
    if (args[0] === "volume" && args[2] === "rearvy-win-test") return {};
    if (args[0] === "inspect" && args[args.length - 1] === "rearvy-win-test") return { stdout: "running|rearvy-win-test\n" };
    return dockerUp(args);
  });
  await createWindowsVm({ run, ...GOOD }).start();
  assert.ok(calls.some((call) => call[1] === "rm" && call.includes("rearvy-win-test")), "old container removed");
  assert.ok(!calls.some((call) => call[1] === "volume" && call[2] === "rm"), "volume never deleted");
  const create = calls.find((call) => call.includes("-d"));
  assert.ok(create.includes("rearvy-win-test:/storage"), "same disk reused");
  assert.ok(create.includes("127.0.0.1:5900:5900"), "now has a screen port");
});

test("starting a stopped computer reuses it instead of creating another", async () => {
  const { run, calls } = fakeDocker((args) => {
    if (args[0] === "inspect" && args[args.length - 1] === "rearvy-windows") return { stdout: "exited|rearvy-windows\n" };
    if (args[0] === "start") return {};
    return dockerUp(args);
  });
  await createWindowsVm({ run, ...GOOD }).start();
  assert.ok(calls.some((call) => call[1] === "start"));
  assert.ok(!calls.some((call) => call.includes("-d")));
});

test("Docker is started or installed only when asked, and install falls back to the download page", async () => {
  const launched = [];
  const vm = createWindowsVm({ run: fakeDocker(() => undefined).run, ...GOOD, launch: (file) => launched.push(file) });
  assert.deepEqual(await vm.startDocker(), { started: true });
  assert.deepEqual(launched, ["C:\\Docker.exe"]);
  const install = await vm.installDocker();
  assert.equal(install.method, "manual");
  assert.match(install.url, /docker\.com/);
  await assert.rejects(createWindowsVm({ run: fakeDocker(() => undefined).run, ...GOOD, dockerDesktopPath: () => null }).startDocker(), /not installed/);
});

test("a start that races Docker's virtualization device is retried until it works", async () => {
  let starts = 0;
  const { run } = fakeDocker((args) => {
    if (args[0] === "inspect" && args[args.length - 1] === "rearvy-windows") return { stdout: "created|rearvy-windows\n" };
    if (args[0] === "start") {
      starts += 1;
      return starts < 3 ? { ok: false, stderr: 'error gathering device information while adding custom device "/dev/kvm": no such file or directory' } : {};
    }
    return dockerUp(args);
  });
  // The fake returns ok:true by default, so mark the early failures explicitly.
  const failing = async (command, args) => {
    const result = await run(command, args);
    return args[0] === "start" && starts < 3 ? { ...result, ok: false, stderr: "no such file or directory /dev/kvm" } : result;
  };
  await createWindowsVm({ run: failing, ...GOOD, retryDelayMs: 0, sleep: async () => {} }).start();
  assert.equal(starts, 3);
});
