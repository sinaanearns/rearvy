import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import yaml from "js-yaml";

const scriptPath = fileURLToPath(new URL("./build-win.mjs", import.meta.url));
const rootDir = path.resolve(path.dirname(scriptPath), "..", "..");

test("Windows release build fails closed when signing is required without credentials", () => {
  const env = { ...process.env, REARVY_REQUIRE_WINDOWS_SIGNING: "true" };
  for (const key of [
    "WIN_CSC_LINK",
    "CSC_LINK",
    "WIN_CSC_KEY_PASSWORD",
    "CSC_KEY_PASSWORD",
    "CSC_KEY_PASSWORD_FILE",
    "CSC_NAME",
  ]) {
    env[key] = "";
  }

  const result = spawnSync(process.execPath, [scriptPath], {
    cwd: rootDir,
    env,
    encoding: "utf8",
    windowsHide: true,
  });

  assert.notEqual(result.status, 0, "required signing must reject an unsigned build");
  const output = `${result.stdout}\n${result.stderr}`;
  assert.match(output, /REARVY_REQUIRE_WINDOWS_SIGNING is enabled/);
  assert.match(output, /WIN_CSC_LINK\/CSC_LINK and WIN_CSC_KEY_PASSWORD\/CSC_KEY_PASSWORD/);
});

test("getCleanWindowsPowerShellEnv isolates Windows PowerShell and removes PowerShell 7 paths", async () => {
  const { getCleanWindowsPowerShellEnv } = await import("./build-win.mjs");
  const originalPsModulePath = process.env.PSModulePath;
  try {
    process.env.PSModulePath = "C:\\Program Files\\PowerShell\\7\\Modules;C:\\Users\\runneradmin\\Documents\\PowerShell\\Modules";
    const cleaned = getCleanWindowsPowerShellEnv({ EXTRA_TEST: "true" });
    assert.equal(cleaned.EXTRA_TEST, "true");
    assert.doesNotMatch(cleaned.PSModulePath, /PowerShell[\\/]7[\\/]Modules/i);
    assert.match(cleaned.PSModulePath, /WindowsPowerShell/i);
  } finally {
    process.env.PSModulePath = originalPsModulePath;
  }
});

test("findSigntool respects an existing SIGNTOOL_PATH", async () => {
  const { findSigntool } = await import("./build-win.mjs");
  const originalSigntoolPath = process.env.SIGNTOOL_PATH;
  const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-signtool-test-"));
  const configuredSigntoolPath = path.join(testDirectory, "signtool.exe");

  try {
    fs.writeFileSync(configuredSigntoolPath, "test executable placeholder");
    process.env.SIGNTOOL_PATH = configuredSigntoolPath;
    assert.equal(findSigntool(), configuredSigntoolPath);
  } finally {
    if (originalSigntoolPath === undefined) {
      delete process.env.SIGNTOOL_PATH;
    } else {
      process.env.SIGNTOOL_PATH = originalSigntoolPath;
    }
    fs.rmSync(testDirectory, { recursive: true, force: true });
  }
});

test("regenerateBlockmap writes the gzip format electron-builder uses", async () => {
  const { regenerateBlockmap } = await import("./build-win.mjs");
  const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-blockmap-test-"));
  const installerPath = path.join(testDirectory, "installer.exe");
  const blockmapPath = `${installerPath}.blockmap`;
  const installerContents = Buffer.alloc(100_000, 0xa5);

  try {
    fs.writeFileSync(installerPath, installerContents);
    await regenerateBlockmap(installerPath);

    const blockmap = JSON.parse(gunzipSync(fs.readFileSync(blockmapPath)).toString("utf8"));
    assert.equal(blockmap.version, "2");
    assert.equal(blockmap.files[0].name, "file");
    assert.equal(blockmap.files[0].sizes.reduce((total, size) => total + size, 0), installerContents.length);
  } finally {
    fs.rmSync(testDirectory, { recursive: true, force: true });
  }
});

test("Windows update metadata is regenerated after installer signing changes its bytes", async () => {
  const {
    getWindowsInstallerIntegrity,
    refreshWindowsUpdateMetadata,
    verifyWindowsUpdateMetadata,
  } = await import("./windows-update-metadata.mjs");
  const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-update-metadata-test-"));
  const installerPath = path.join(testDirectory, "RearvyUserSetup-x64-0.1.32.exe");
  const metadataPath = path.join(testDirectory, "latest.yml");

  try {
    fs.writeFileSync(installerPath, "unsigned installer");
    const beforeSigning = await getWindowsInstallerIntegrity(installerPath);
    fs.writeFileSync(metadataPath, yaml.dump({
      version: "0.1.32",
      files: [{
        url: path.basename(installerPath),
        sha512: beforeSigning.sha512,
        size: beforeSigning.size,
      }],
      path: path.basename(installerPath),
      sha512: beforeSigning.sha512,
      releaseDate: "2026-09-26T12:38:24.401Z",
    }));

    fs.appendFileSync(installerPath, " authenticode signature");
    await assert.rejects(
      verifyWindowsUpdateMetadata(installerPath, metadataPath, "0.1.32"),
      /does not match/
    );

    const afterSigning = await refreshWindowsUpdateMetadata(installerPath, metadataPath, "0.1.32");
    assert.deepEqual(await verifyWindowsUpdateMetadata(installerPath, metadataPath, "0.1.32"), afterSigning);
    const manifest = yaml.load(fs.readFileSync(metadataPath, "utf8"));
    assert.equal(manifest.files[0].sha512, afterSigning.sha512);
    assert.equal(manifest.sha512, afterSigning.sha512);
    assert.equal(manifest.files[0].size, afterSigning.size);
    assert.equal(manifest.releaseDate, "2026-09-26T12:38:24.401Z");
  } finally {
    fs.rmSync(testDirectory, { recursive: true, force: true });
  }
});

test("Windows metadata repair refuses a manifest for another installer", async () => {
  const { refreshWindowsUpdateMetadata } = await import("./windows-update-metadata.mjs");
  const testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-update-metadata-test-"));
  const installerPath = path.join(testDirectory, "RearvyUserSetup-x64-0.1.32.exe");
  const metadataPath = path.join(testDirectory, "latest.yml");
  const unrelatedManifest = yaml.dump({
    version: "0.1.31",
    files: [{ url: "RearvyUserSetup-x64-0.1.31.exe", sha512: "stale", size: 1 }],
    path: "RearvyUserSetup-x64-0.1.31.exe",
    sha512: "stale",
  });

  try {
    fs.writeFileSync(installerPath, "new installer");
    fs.writeFileSync(metadataPath, unrelatedManifest);
    await assert.rejects(
      refreshWindowsUpdateMetadata(installerPath, metadataPath, "0.1.32"),
      /Invalid Windows update metadata/
    );
    assert.equal(fs.readFileSync(metadataPath, "utf8"), unrelatedManifest);
  } finally {
    fs.rmSync(testDirectory, { recursive: true, force: true });
  }
});

test("native NSIS staging requires the compiler and the elevation helper", async (t) => {
  const { stageNativeNsis } = await import("./build-win.mjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-nsis-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const output = path.join(root, "native");
  fs.mkdirSync(path.join(root, "windows", "Bin"), { recursive: true });
  fs.writeFileSync(path.join(root, "windows", "Bin", "makensis.exe"), "compiler");
  assert.throws(() => stageNativeNsis(root, output), /Incomplete/);
  fs.writeFileSync(path.join(root, "elevate.exe"), "helper");
  stageNativeNsis(root, output);
  assert.equal(fs.readFileSync(path.join(output, "Bin", "makensis.exe"), "utf8"), "compiler");
  assert.equal(fs.readFileSync(path.join(output, "elevate.exe"), "utf8"), "helper");
});
