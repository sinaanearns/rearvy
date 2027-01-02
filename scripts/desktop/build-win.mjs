import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertDesktopReleaseVersions } from "./assert-release-versions.mjs";
import { generateShowcase } from "./generate-nsis-assets.mjs";
import { refreshWindowsUpdateMetadata, verifyWindowsUpdateMetadata } from "./windows-update-metadata.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const desktopDir = path.join(rootDir, "desktop-app");
const desktopRequire = createRequire(path.join(desktopDir, "package.json"));
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const releaseDir = path.join(rootDir, "desktop-release", stamp);
const desktopPackageJson = JSON.parse(
  fs.readFileSync(path.join(desktopDir, "package.json"), "utf8")
);
const productName = desktopPackageJson.build?.productName || "Rearvy";
const version = desktopPackageJson.version;
const versionedInstallerName = `${productName}UserSetup-x64-${version}.exe`;
const builderBin = path.join(
  desktopDir,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "electron-builder.cmd" : "electron-builder"
);
const nsisStdUtilsSource = path.join(
  rootDir,
  "third_party",
  "nsis-stdutils",
  "x86-unicode",
  "StdUtils.dll"
);
const nsisStdUtilsSha256 = "b72e9013a6204e9f01076dc38dabbf30870d44dfc66962adbf73619d4331601e";

/**
 * Electron Builder's NSIS 3.12 bundle already has its built-in plug-ins in
 * NSISDIR. Adding that whole directory again makes NSIS reject duplicate
 * plug-in commands. Rearvy needs only StdUtils for the showcase timer, so we
 * give Electron Builder a small, verified plug-in resource directory instead.
 */
export function prepareNsisStdUtilsResources(
  resourcesRoot = path.join(desktopDir, ".generated", "nsis-stdutils-resources")
) {
  if (!fs.existsSync(nsisStdUtilsSource)) {
    throw new Error(`Missing vendored NSIS StdUtils plug-in: ${nsisStdUtilsSource}`);
  }

  const sourceHash = createHash("sha256")
    .update(fs.readFileSync(nsisStdUtilsSource))
    .digest("hex");
  if (sourceHash !== nsisStdUtilsSha256) {
    throw new Error(
      `Vendored NSIS StdUtils checksum mismatch. Expected ${nsisStdUtilsSha256}, received ${sourceHash}.`
    );
  }

  fs.rmSync(resourcesRoot, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  const pluginDirectory = path.join(resourcesRoot, "plugins", "x86-unicode");
  fs.mkdirSync(pluginDirectory, { recursive: true });
  fs.copyFileSync(nsisStdUtilsSource, path.join(pluginDirectory, "StdUtils.dll"));
  return resourcesRoot;
}

function loadDotEnvLocal() {
  const envPath = path.join(rootDir, ".env.local");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const blockedKeys = new Set(["NODE_ENV", "BABEL_ENV"]);

  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separator = trimmed.indexOf("=");
    if (separator === -1) {
      continue;
    }

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!key || blockedKeys.has(key)) {
      continue;
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const useWindowsCmdWrapper = process.platform === "win32" && /(?:^|\\|\/)(?:npm\.cmd|electron-builder\.cmd)$/i.test(command);
    const quoteWindowsArg = (value) => {
      const text = String(value);
      if (!/[\s"^&|<>]/.test(text)) {
        return text;
      }

      return `"${text.replaceAll('"', '\\"')}"`;
    };
    const wrappedCommand = useWindowsCmdWrapper
      ? [command, ...args].map(quoteWindowsArg).join(" ")
      : args;
    const child = spawn(
      useWindowsCmdWrapper ? "cmd.exe" : command,
      useWindowsCmdWrapper ? ["/d", "/s", "/c", wrappedCommand] : wrappedCommand,
      {
      cwd: options.cwd || rootDir,
      env: {
        ...(options.env || process.env),
        ELECTRON_RUN_AS_NODE: "",
      },
      shell: false,
      stdio: "inherit",
      windowsHide: false,
      }
    );

    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(new Error(`${command} exited with code ${code}`));
    });
  });
}

function runForStatus(command, args, options = {}) {
  return spawnSync(command, args, {
    cwd: options.cwd || rootDir,
    env: {
      ...(options.env || process.env),
      ELECTRON_RUN_AS_NODE: "",
    },
    encoding: "utf8",
    shell: false,
    windowsHide: true,
  });
}

function removeDirectoryIfExists(directoryPath) {
  fs.rmSync(directoryPath, {
    recursive: true,
    force: true,
    maxRetries: 8,
    retryDelay: 250,
  });
}

function getSigningCertificatePath() {
  const link = process.env.WIN_CSC_LINK || process.env.CSC_LINK;
  if (!link) {
    return null;
  }

  if (link.startsWith("file://")) {
    const decodedPath = decodeURIComponent(link.slice("file://".length));
    if (process.platform === "win32" && /^\/[A-Za-z]:[\\/]/.test(decodedPath)) {
      return decodedPath.slice(1);
    }

    return decodedPath;
  }

  if (/^[A-Za-z]:[\\/]/.test(link) || link.startsWith("\\\\")) {
    return link;
  }

  const tempCertPath = path.join(releaseDir, "rearvy-signing-cert.pfx");
  fs.mkdirSync(releaseDir, { recursive: true });
  fs.writeFileSync(tempCertPath, Buffer.from(link, "base64"));
  return tempCertPath;
}

function getSigningPassword() {
  return process.env.WIN_CSC_KEY_PASSWORD || process.env.CSC_KEY_PASSWORD || "";
}

function isWindowsSigningRequired() {
  return /^(1|true|yes)$/i.test(process.env.REARVY_REQUIRE_WINDOWS_SIGNING || "");
}

function summarizeProcessFailure(result) {
  const details = [result.stdout, result.stderr]
    .join("\n")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  return details.slice(-4).join(" ") || `process exited with code ${result.status}`;
}

export function findSigntool() {
  if (process.env.SIGNTOOL_PATH && fs.existsSync(process.env.SIGNTOOL_PATH)) {
    return process.env.SIGNTOOL_PATH;
  }

  const windowsKitsRoot = process.env["ProgramFiles(x86)"]
    ? path.join(process.env["ProgramFiles(x86)"], "Windows Kits", "10", "bin")
    : "C:\\Program Files (x86)\\Windows Kits\\10\\bin";

  if (fs.existsSync(windowsKitsRoot)) {
    try {
      const entries = fs.readdirSync(windowsKitsRoot, { withFileTypes: true });
      const versions = entries
        .filter((e) => e.isDirectory() && e.name.startsWith("10."))
        .map((e) => e.name)
        .sort()
        .reverse();

      for (const ver of versions) {
        const candidate = path.join(windowsKitsRoot, ver, "x64", "signtool.exe");
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }

      const ackCandidate = path.join(windowsKitsRoot, "..", "App Certification Kit", "signtool.exe");
      if (fs.existsSync(ackCandidate)) {
        return ackCandidate;
      }
    } catch {
      // Fall through to ProgramFiles check
    }
  }

  const programFilesKits = process.env.ProgramFiles
    ? path.join(process.env.ProgramFiles, "Windows Kits", "10", "bin")
    : "C:\\Program Files\\Windows Kits\\10\\bin";

  if (fs.existsSync(programFilesKits)) {
    try {
      const entries = fs.readdirSync(programFilesKits, { withFileTypes: true });
      const versions = entries
        .filter((e) => e.isDirectory() && e.name.startsWith("10."))
        .map((e) => e.name)
        .sort()
        .reverse();

      for (const ver of versions) {
        const candidate = path.join(programFilesKits, ver, "x64", "signtool.exe");
        if (fs.existsSync(candidate)) {
          return candidate;
        }
      }
    } catch {
      // Fall through
    }
  }

  return null;
}

export function getCleanWindowsPowerShellEnv(extraEnv = {}) {
  const systemRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
  const programFiles = process.env.ProgramFiles || "C:\\Program Files";
  const programFilesX86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";

  const cleanPsModulePath = [
    path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "Modules"),
    path.join(programFiles, "WindowsPowerShell", "Modules"),
    path.join(programFilesX86, "WindowsPowerShell", "Modules"),
  ]
    .filter((p) => {
      try {
        return fs.existsSync(p);
      } catch {
        return false;
      }
    })
    .join(path.delimiter);

  return {
    ...process.env,
    PSModulePath: cleanPsModulePath,
    ...extraEnv,
  };
}

function validateSigningCertificate(certificatePath, password) {
  if (!certificatePath || !password) {
    return {
      ok: false,
      reason: "WIN_CSC_LINK/CSC_LINK and WIN_CSC_KEY_PASSWORD/CSC_KEY_PASSWORD are both required",
    };
  }

  if (!fs.existsSync(certificatePath)) {
    return {
      ok: false,
      reason: `certificate file does not exist at ${certificatePath}`,
    };
  }

  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$cert = $null",
    "try { $cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($env:REARVY_SIGN_CERT, $env:REARVY_SIGN_PASSWORD, [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable); if (-not $cert.HasPrivateKey) { throw 'Certificate does not contain a private key.' } } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 } finally { if ($null -ne $cert) { $cert.Dispose() } }",
  ].join("; ");

  const result = runForStatus("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    cwd: rootDir,
    env: getCleanWindowsPowerShellEnv({
      REARVY_SIGN_CERT: certificatePath,
      REARVY_SIGN_PASSWORD: password,
    }),
  });

  if (result.error) {
    return {
      ok: false,
      reason: result.error.message,
    };
  }

  if (result.status !== 0) {
    return {
      ok: false,
      reason: summarizeProcessFailure(result),
    };
  }

  return { ok: true };
}

function getUnsignedBuilderEnv() {
  const env = { ...process.env };

  // Keep electron-builder's Windows resource editing enabled so app metadata
  // and icons are embedded, while preventing any automatic code signing.
  delete env.WIN_CSC_LINK;
  delete env.CSC_LINK;
  delete env.WIN_CSC_KEY_PASSWORD;
  delete env.CSC_KEY_PASSWORD;
  delete env.CSC_KEY_PASSWORD_FILE;
  delete env.CSC_NAME;

  // Release builds use the explicitly pinned NSIS toolset and the verified
  // one-plugin resource directory prepared below. Do not inherit an arbitrary
  // local compiler or plug-in directory from the invoking shell.
  delete env.ELECTRON_BUILDER_NSIS_DIR;
  delete env.ELECTRON_BUILDER_NSIS_RESOURCES_DIR;

  return env;
}

// The pinned unified bundle's .cmd shim loses quotes in NSIS -X arguments.
// Use its native Windows layout and keep the elevation helper alongside it.
export function stageNativeNsis(bundle, destination) {
  const windows = path.join(bundle, "windows");
  const elevate = path.join(bundle, "elevate.exe");
  if (!fs.existsSync(path.join(windows, "Bin", "makensis.exe")) || !fs.existsSync(elevate)) {
    throw new Error("Incomplete native NSIS bundle");
  }
  fs.cpSync(windows, destination, { recursive: true });
  fs.copyFileSync(elevate, path.join(destination, "elevate.exe"));
  return destination;
}

async function getWindowsInstallerBuilderEnv() {
  const env = {
    ...getUnsignedBuilderEnv(),
    ELECTRON_BUILDER_NSIS_RESOURCES_DIR: prepareNsisStdUtilsResources(),
  };
  if (process.platform === "win32") {
    const { getMakeNsisPath } = desktopRequire("app-builder-lib/out/toolsets/windows.js");
    const previous = process.env.ELECTRON_BUILDER_NSIS_DIR;
    delete process.env.ELECTRON_BUILDER_NSIS_DIR;
    try {
      const compiler = await getMakeNsisPath(desktopPackageJson.build.toolsets.nsis);
      if (path.extname(compiler.path) === ".cmd") {
        env.ELECTRON_BUILDER_NSIS_DIR = stageNativeNsis(path.dirname(compiler.path), path.join(releaseDir, "native-nsis"));
      }
    } finally {
      if (previous !== undefined) process.env.ELECTRON_BUILDER_NSIS_DIR = previous;
    }
  }
  return env;
}

async function signWindowsFile(filePath) {
  const certificatePath = getSigningCertificatePath();
  const password = getSigningPassword();

  if (!certificatePath || !password) {
    throw new Error("Windows signing requires WIN_CSC_LINK/CSC_LINK and WIN_CSC_KEY_PASSWORD/CSC_KEY_PASSWORD.");
  }

  if (!fs.existsSync(certificatePath)) {
    throw new Error(`Windows signing certificate does not exist: ${certificatePath}`);
  }

  const signtool = findSigntool();
  if (signtool) {
    console.log(`Signing ${filePath} with signtool.exe (${signtool})`);
    try {
      await run(
        signtool,
        [
          "sign",
          "/f",
          certificatePath,
          "/p",
          password,
          "/tr",
          "http://timestamp.digicert.com",
          "/td",
          "sha256",
          "/fd",
          "sha256",
          filePath,
        ],
        { cwd: rootDir }
      );
      return;
    } catch (error) {
      console.warn(
        `signtool.exe signing failed: ${error instanceof Error ? error.message : String(error)}. Falling back to PowerShell Set-AuthenticodeSignature.`
      );
    }
  }

  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$secModule = Join-Path $env:SystemRoot 'System32\\WindowsPowerShell\\v1.0\\Modules\\Microsoft.PowerShell.Security\\Microsoft.PowerShell.Security.psd1'",
    "if (Test-Path $secModule) { Import-Module $secModule -Force -ErrorAction SilentlyContinue } else { Import-Module Microsoft.PowerShell.Security -ErrorAction SilentlyContinue }",
    "$cert = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new($env:REARVY_SIGN_CERT, $env:REARVY_SIGN_PASSWORD, [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::Exportable)",
    "$result = Set-AuthenticodeSignature -FilePath $env:REARVY_SIGN_TARGET -Certificate $cert -TimestampServer 'http://timestamp.digicert.com'",
    "if ($result.Status -ne 'Valid') { throw \"Signing failed for $env:REARVY_SIGN_TARGET: $($result.Status) $($result.StatusMessage)\" }",
  ].join("; ");

  console.log(`Signing ${filePath} with PowerShell Set-AuthenticodeSignature`);
  await run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    cwd: rootDir,
    env: getCleanWindowsPowerShellEnv({
      REARVY_SIGN_CERT: certificatePath,
      REARVY_SIGN_PASSWORD: password,
      REARVY_SIGN_TARGET: filePath,
    }),
  });
}

async function trySignWindowsFile(filePath) {
  try {
    await signWindowsFile(filePath);
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (isWindowsSigningRequired()) {
      throw new Error(`Windows signing failed and REARVY_REQUIRE_WINDOWS_SIGNING is enabled: ${message}`);
    }

    console.warn(`Windows signing failed for ${filePath}; continuing with unsigned artifact. ${message}`);
    return false;
  }
}

export async function regenerateBlockmap(filePath) {
  const blockmapPath = `${filePath}.blockmap`;

  try {
    const { buildBlockMap } = desktopRequire("app-builder-lib/out/targets/blockmap/blockmap.js");
    if (typeof buildBlockMap !== "function") {
      throw new Error("The installed app-builder-lib does not expose buildBlockMap.");
    }

    console.log(`Regenerating blockmap for ${filePath}`);
    await buildBlockMap(filePath, "gzip", blockmapPath);
  } catch (error) {
    throw new Error(
      `The electron-builder blockmap API is unavailable or failed while processing ${filePath}. ` +
        "Install the desktop build dependencies and retry the signed release.",
      { cause: error }
    );
  }
}

async function buildDesktopWebsiteBundle() {
  await run(process.execPath, ["scripts/verify-desktop-firebase.cjs"], {
    cwd: path.join(rootDir, "website"),
  });
  const nextDir = path.join(rootDir, "website", ".next");
  if (path.relative(path.join(rootDir, "website"), nextDir).startsWith("..")) {
    throw new Error(`Refusing to clean unexpected Next build path: ${nextDir}`);
  }

  removeDirectoryIfExists(nextDir);

  console.log("Building website bundle for the desktop app...");
  await run(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", "build"],
    {
      cwd: path.join(rootDir, "website"),
      env: {
        ...process.env,
        NEXT_PUBLIC_DESKTOP_BUILD: "true",
      },
    }
  );

  // Electron Builder omits top-level node_modules from this extra resource,
  // while it retains traced modules nested under website/node_modules.
  // Keep the standalone server's dependencies in the packaged layout that
  // website-runtime.cjs resolves through NODE_PATH.
  const standaloneRoot = path.join(nextDir, "standalone");
  const rootTracedModules = path.join(standaloneRoot, "node_modules");
  const packagedTracedModules = path.join(standaloneRoot, "website", "node_modules");
  if (
    fs.existsSync(path.join(rootTracedModules, "next")) &&
    !fs.existsSync(path.join(packagedTracedModules, "next"))
  ) {
    fs.cpSync(rootTracedModules, packagedTracedModules, { recursive: true });
  }

  const tracedDownloadsDir = path.join(
    rootDir,
    "website",
    ".next",
    "standalone",
    "website",
    "public",
    "downloads"
  );

  if (fs.existsSync(tracedDownloadsDir)) {
    removeDirectoryIfExists(tracedDownloadsDir);
  }
}

export async function runDesktopWinBuild() {
  loadDotEnvLocal();
  assertDesktopReleaseVersions(rootDir);

  const signingCertificatePath = getSigningCertificatePath();
  const signingPassword = getSigningPassword();
  const signingValidation = validateSigningCertificate(signingCertificatePath, signingPassword);
  const hasSigningCertificate = signingValidation.ok;
  const hasSigningConfiguration = Boolean(signingCertificatePath || signingPassword);

  if (isWindowsSigningRequired() && !hasSigningCertificate) {
    throw new Error(
      `REARVY_REQUIRE_WINDOWS_SIGNING is enabled, but Windows signing is unavailable: ${signingValidation.reason}.`
    );
  }

  if (!hasSigningCertificate && hasSigningConfiguration) {
    const message = `Windows signing is configured but unavailable: ${signingValidation.reason}.`;
    console.warn(`${message} Building unsigned and skipping executable signing.`);
  }

  const agentPython = path.join(desktopDir, ".generated/agent-s-runtime/python/python.exe");
  const agentManifest = path.join(desktopDir, ".generated/agent-s-runtime/runtime-manifest.json");
  if (!fs.existsSync(agentPython) || !fs.existsSync(agentManifest)) {
    console.log("Agent S runtime not found; preparing bundled runtime with npm run agent-s:prepare...");
    try {
      await run(process.execPath, [path.join(rootDir, "scripts/agent-s/prepare.mjs")]);
    } catch (prepareError) {
      console.warn("Automatic Agent S preparation attempt failed:", prepareError?.message || prepareError);
    }
  }
  if (!fs.existsSync(agentPython) || !fs.existsSync(agentManifest)) {
    throw new Error("Prepare the bundled Agent S runtime with npm run agent-s:prepare before building Windows.");
  }
  await run(agentPython, ["-s", "scripts/agent-s/verify.py", "--runtime", path.join(desktopDir, ".generated/agent-s-runtime")]);
  await run(agentPython, ["-B", "scripts/agent-s/pack-source.py"]);

  console.log(`Building Windows installer in ${releaseDir}`);
  await generateShowcase();
  await buildDesktopWebsiteBundle();

  let installerWasSigned = false;
  if (!hasSigningCertificate) {
    if (hasSigningConfiguration) {
      console.log("Windows signing is unavailable; building unsigned while preserving executable metadata/icon editing.");
    } else {
      console.log("No Windows signing certificate configured; building unsigned while preserving executable metadata/icon editing.");
    }
    {
      const args = [
        "--publish",
        "never",
        "--win",
        "nsis",
        "--x64",
        `--config.directories.output=${releaseDir}`,
        "--config.compression=store",
      ];

      await run(builderBin, args, {
        cwd: desktopDir,
        env: await getWindowsInstallerBuilderEnv(),
      });
    }

    // Generate blockmap for unsigned build (required by post-desktop-build.mjs)
    const installerPath = path.join(releaseDir, versionedInstallerName);
    if (!fs.existsSync(installerPath)) {
      throw new Error(`Expected installer was not created: ${installerPath}`);
    }
  } else {
    console.log("Windows signing certificate configured; using Windows-native signing flow.");

    {
      const args = [
        "--publish",
        "never",
        "--dir",
        `--config.directories.output=${releaseDir}`,
        "--config.compression=store",
      ];

      await run(builderBin, args, {
        cwd: desktopDir,
        env: await getWindowsInstallerBuilderEnv(),
      });
    }

    const unpackedDir = path.join(releaseDir, "win-unpacked");
    const unpackedExe = path.join(unpackedDir, `${productName}.exe`);
    await trySignWindowsFile(unpackedExe);

    {
      const args = [
        "--publish",
        "never",
        "--win",
        "nsis",
        "--x64",
        `--prepackaged=${unpackedDir}`,
        `--config.directories.output=${releaseDir}`,
        "--config.compression=store",
      ];

      await run(builderBin, args, {
        cwd: desktopDir,
        env: await getWindowsInstallerBuilderEnv(),
      });
    }

    const installerPath = path.join(releaseDir, versionedInstallerName);
    if (!fs.existsSync(installerPath)) {
      throw new Error(`Expected installer was not created: ${installerPath}`);
    }

    installerWasSigned = await trySignWindowsFile(installerPath);
    await regenerateBlockmap(installerPath);
  }

  const installerPath = path.join(releaseDir, versionedInstallerName);
  const metadataPath = path.join(releaseDir, "latest.yml");
  await run(process.execPath, ["scripts/agent-s/check-package.mjs", path.join(releaseDir, "win-unpacked", "resources")]);
  if (installerWasSigned) {
    // electron-builder writes latest.yml before the final Authenticode signature.
    // Signing changes the installer bytes, so its hash and size must be updated.
    await refreshWindowsUpdateMetadata(installerPath, metadataPath, version);
  }
  await verifyWindowsUpdateMetadata(installerPath, metadataPath, version);

  await run(process.execPath, ["scripts/post-desktop-build.mjs"], {
    cwd: rootDir,
    env: {
      ...process.env,
      DESKTOP_RELEASE_DIR: releaseDir,
    },
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await runDesktopWinBuild();
}
