"use strict";

/**
 * The user's own Windows computer: a Windows 11 virtual machine run by Docker on this PC (the dockur/windows image,
 * which uses the PC's hardware virtualization). Nothing is hosted by Rearvy. Users who do not set it up simply have
 * no computer for their agent.
 *
 * This module only talks to the Docker command line. It never touches anything inside Windows. It never downloads
 * or installs anything on its own: each of those steps is a separate call the user starts from a button.
 */

const { execFile, spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CONTAINER = "rearvy-windows";
const VOLUME = "rearvy-windows";
// A Windows computer set up before this app managed it kept its disk in a volume under this name. It is adopted, not reinstalled.
const LEGACY_NAMES = ["rearvy-win-test"];
const IMAGE = "dockurr/windows";
const SCREEN_PORT = 5900;
const WEB_PORT = 8006;
const GIB = 1024 ** 3;
const DOCKER_DOWNLOAD_URL = "https://www.docker.com/products/docker-desktop/";

// What the VM itself takes, and what the PC needs beyond it so it stays usable.
const VM_RAM = "4G";
const VM_CORES = "4";
const VM_DISK = "40G";
const MIN_TOTAL_RAM_BYTES = 12 * GIB * 0.9; // "12 GB" machines report a little under
const MIN_FREE_DISK_BYTES = 55 * GIB;

function defaultRun(command, args, { timeoutMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({ ok: !error, code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

function freeDiskBytes(directory) {
  try {
    const stats = fs.statfsSync(directory);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
}

function defaultDockerDesktopPath() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || "", "Programs", "DockerDesktop", "Docker Desktop.exe"),
    path.join(process.env.ProgramFiles || "C:\\Program Files", "Docker", "Docker", "Docker Desktop.exe"),
  ];
  return candidates.find((candidate) => candidate && fs.existsSync(candidate)) || null;
}

function createWindowsVm({
  run = defaultRun,
  platform = process.platform,
  totalMemory = () => os.totalmem(),
  freeDisk = freeDiskBytes,
  diskPath = os.homedir(),
  dockerDesktopPath = defaultDockerDesktopPath,
  launch = (file) => spawn(file, [], { detached: true, stdio: "ignore", windowsHide: false }).unref(),
  retries = 12,
  retryDelayMs = 5000,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  const docker = (args, options) => run("docker", args, options);

  /**
   * Docker answers a minute or so before its virtualization device (/dev/kvm) exists after Docker Desktop starts, and
   * a start in that window fails with "no such file or directory". That passes by itself, so wait and try again.
   */
  async function dockerWhenVirtualizationReady(args, options) {
    let result = await docker(args, options);
    let loaded = false;
    for (let attempt = 0; attempt < retries && !result.ok && /kvm/.test(result.stderr); attempt += 1) {
      // Docker's WSL kernel ships KVM as modules that nothing loads on its own, so /dev/kvm can stay missing for good.
      if (!loaded && platform === "win32") {
        loaded = true;
        for (const kernelModule of ["kvm_intel", "kvm_amd"]) await run("wsl", ["-d", "docker-desktop", "-e", "modprobe", kernelModule], { timeoutMs: 20_000 });
      }
      await sleep(retryDelayMs);
      result = await docker(args, options);
    }
    return result;
  }

  /** Is Docker answering? Is it installed at all? Separates "start it" from "install it". */
  async function dockerState() {
    const version = await docker(["version", "--format", "{{.Server.Version}}"], { timeoutMs: 20_000 });
    if (version.ok) return { state: "running", version: version.stdout.trim() };
    return { state: dockerDesktopPath() || (await docker(["--version"], { timeoutMs: 10_000 })).ok ? "stopped" : "missing" };
  }

  /** The names this PC already uses for its Windows computer, if one was set up before. */
  async function existing() {
    for (const name of [CONTAINER, ...LEGACY_NAMES]) {
      const volume = await docker(["volume", "inspect", name], { timeoutMs: 15_000 });
      const container = await docker(["inspect", "--format", "{{.State.Status}}|{{range .Mounts}}{{.Name}}{{end}}", name], { timeoutMs: 15_000 });
      if (volume.ok || container.ok) {
        const [state, mounted] = container.ok ? container.stdout.trim().split("|") : [null, ""];
        return { name, volume: volume.ok ? name : mounted || null, container: container.ok ? name : null, state };
      }
    }
    return null;
  }

  /**
   * Everything that must be true before Windows can run here, each with a plain reason, and the one thing to do next:
   * install-docker, start-docker, fix (something only the user can change), create (first install), or start.
   */
  async function preflight() {
    const checks = [];
    const add = (id, label, ok, detail) => checks.push({ id, label, ok, detail });

    add("windows", "Windows PC", platform === "win32", platform === "win32" ? "" : "The Windows computer is set up from the Windows app.");

    const memory = totalMemory();
    add("memory", "12 GB of memory or more", memory >= MIN_TOTAL_RAM_BYTES, `This PC has ${(memory / GIB).toFixed(1)} GB. Windows uses 4 GB of it.`);

    const dockerNow = await dockerState();
    add(
      "docker",
      "Docker Desktop is running",
      dockerNow.state === "running",
      dockerNow.state === "running" ? `Docker ${dockerNow.version}.` : dockerNow.state === "stopped" ? "Docker Desktop is installed but not running." : "Docker Desktop is not installed."
    );

    const found = dockerNow.state === "running" ? await existing() : null;
    const installedBefore = Boolean(found?.volume || found?.container);

    // Space is only needed for a first install; a Windows computer that already exists has its disk.
    const free = freeDisk(diskPath);
    const diskOk = installedBefore || free === null || free >= MIN_FREE_DISK_BYTES;
    add(
      "disk",
      installedBefore ? "Windows disk already exists" : "55 GB of free disk space",
      diskOk,
      installedBefore ? "Already installed on this PC." : free === null ? "Could not read free space." : `${(free / GIB).toFixed(0)} GB free.`
    );

    if (dockerNow.state === "running") {
      const kvm = await docker(["run", "--rm", "--device", "/dev/kvm", "alpine", "ls", "/dev/kvm"], { timeoutMs: 120_000 });
      add(
        "virtualization",
        "Hardware virtualization is on",
        kvm.ok,
        kvm.ok ? "" : "Turn on virtualization (Intel VT-x or AMD-V) in the PC's BIOS, and use Docker Desktop's WSL 2 engine."
      );
    } else {
      add("virtualization", "Hardware virtualization is on", false, "Checked once Docker is running.");
    }

    const ok = checks.every((check) => check.ok);
    let next;
    if (dockerNow.state === "missing") next = "install-docker";
    else if (dockerNow.state === "stopped") next = "start-docker";
    else if (!ok) next = "fix";
    else next = installedBefore ? "start" : "create";
    return { ok, checks, installedBefore, docker: dockerNow.state, next };
  }

  /**
   * installing: the container runs but Windows is not up yet. ready: the desktop can be used.
   * docker-missing / docker-stopped: Docker has to be installed or started first.
   */
  async function status() {
    const dockerNow = await dockerState();
    if (dockerNow.state === "missing") return { state: "docker-missing", screenPort: SCREEN_PORT, downloadUrl: DOCKER_DOWNLOAD_URL };
    if (dockerNow.state === "stopped") return { state: "docker-stopped", screenPort: SCREEN_PORT };
    const found = await existing();
    if (!found?.container) return { state: found?.volume ? "stopped" : "not-installed", screenPort: SCREEN_PORT };
    if (found.state !== "running") return { state: "stopped", screenPort: SCREEN_PORT };
    const up = await docker(["exec", found.container, "bash", "-c", "timeout 2 bash -c '</dev/tcp/172.30.0.2/3389'"], { timeoutMs: 15_000 });
    return { state: up.ok ? "ready" : "starting", screenPort: SCREEN_PORT, webPort: WEB_PORT };
  }

  /** Opens Docker Desktop (it is already installed). Returns at once; Docker takes a minute to come up. */
  async function startDocker() {
    const file = dockerDesktopPath();
    if (!file) throw new Error("Docker Desktop is not installed.");
    launch(file);
    return { started: true };
  }

  /**
   * Installs Docker Desktop with Windows' own package manager, only when the user asked. Without winget the user is
   * sent to Docker's download page instead.
   */
  async function installDocker() {
    const winget = await run("winget", ["--version"], { timeoutMs: 15_000 });
    if (!winget.ok) return { method: "manual", url: DOCKER_DOWNLOAD_URL };
    const result = await run(
      "winget",
      ["install", "-e", "--id", "Docker.DockerDesktop", "--accept-package-agreements", "--accept-source-agreements"],
      { timeoutMs: 30 * 60_000 }
    );
    if (!result.ok) return { method: "manual", url: DOCKER_DOWNLOAD_URL, detail: (result.stderr || result.stdout).trim().slice(0, 300) };
    return { method: "winget" };
  }

  /** Starts the existing Windows computer, or creates it the first time (that downloads and installs Windows). */
  async function start() {
    const found = await existing();
    if (found?.container === CONTAINER && found.state === "running") return status();
    if (found?.container === CONTAINER) {
      const started = await dockerWhenVirtualizationReady(["start", CONTAINER], { timeoutMs: 60_000 });
      if (!started.ok) throw new Error(`Could not start the Windows computer: ${started.stderr.trim().slice(0, 200)}`);
      return status();
    }
    // A computer from before this app managed it has no screen port. Its disk (the volume) is kept; only the empty shell is replaced.
    if (found?.container) {
      // Shut Windows down properly first: killing a VM that has not finished its first setup makes Docker reinstall it.
      if (found.state === "running") await docker(["stop", "-t", "120", found.container], { timeoutMs: 150_000 });
      await docker(["rm", found.container], { timeoutMs: 60_000 });
    }
    const volume = found?.volume || VOLUME;
    const created = await dockerWhenVirtualizationReady(
      [
        "run", "-d", "--name", CONTAINER, "--restart", "unless-stopped",
        "--device", "/dev/kvm", "--device", "/dev/net/tun", "--cap-add", "NET_ADMIN",
        // The screen and the live view are reachable from this PC only.
        "-p", `127.0.0.1:${SCREEN_PORT}:5900`, "-p", `127.0.0.1:${WEB_PORT}:8006`,
        "-e", "VERSION=11", "-e", `RAM_SIZE=${VM_RAM}`, "-e", `CPU_CORES=${VM_CORES}`, "-e", `DISK_SIZE=${VM_DISK}`,
        // A generic CPU model keeps Windows from crashing on hybrid Intel processors under WSL 2.
        "-e", "CPU_MODEL=Skylake-Client-v4",
        "-v", `${volume}:/storage`,
        IMAGE,
      ],
      { timeoutMs: 15 * 60_000 }
    );
    if (!created.ok) throw new Error(`Could not create the Windows computer: ${created.stderr.trim().slice(0, 300)}`);
    return status();
  }

  async function stop() {
    const found = await existing();
    if (found?.container && found.state === "running") await docker(["stop", "-t", "30", found.container], { timeoutMs: 90_000 });
    return status();
  }

  /** Deletes the computer and everything on it. */
  async function remove() {
    const found = await existing();
    if (found?.container) await docker(["rm", "-f", found.container], { timeoutMs: 60_000 });
    if (found?.volume) await docker(["volume", "rm", found.volume], { timeoutMs: 60_000 });
    return status();
  }

  return { preflight, status, start, stop, remove, startDocker, installDocker };
}

module.exports = { createWindowsVm, CONTAINER, SCREEN_PORT, WEB_PORT, DOCKER_DOWNLOAD_URL };
