import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { generateShowcase, writeBmp } from "./generate-nsis-assets.mjs";
import { installerSlides, renderInstallerSlide } from "./installer-slides.mjs";
import { prepareNsisStdUtilsResources } from "./build-win.mjs";

const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const desktopRequire = createRequire(path.join(repoRoot, "desktop-app", "package.json"));
const { getMakeNsisPath } = desktopRequire("app-builder-lib/out/toolsets/windows.js");
const desktopBuildConfig = JSON.parse(
  fs.readFileSync(path.join(repoRoot, "desktop-app", "package.json"), "utf8"),
).build;

async function resolveNsisCompiler() {
  if (process.env.MAKENSIS_PATH) {
    return { path: process.env.MAKENSIS_PATH, env: process.env };
  }

  const tool = await getMakeNsisPath(desktopBuildConfig.toolsets?.nsis);
  if (path.basename(tool.path).toLowerCase() !== "makensis.cmd") {
    return { path: tool.path, env: { ...process.env, ...(tool.env || {}) } };
  }

  const nsisDirectory = path.join(path.dirname(tool.path), "windows");
  return {
    path: path.join(nsisDirectory, "makensis.exe"),
    env: { ...process.env, ...(tool.env || {}), NSISDIR: nsisDirectory },
  };
}

test("NSIS bitmap stores padded rows bottom-up in BGR order", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-bitmap-"));
  try {
    const target = path.join(directory, "test.bmp");
    writeBmp(target, Buffer.from([255, 0, 0, 0, 255, 0]), {
      width: 1, height: 2, channels: 3,
    });
    const bitmap = fs.readFileSync(target);
    assert.equal(bitmap.toString("ascii", 0, 2), "BM");
    assert.equal(bitmap.readUInt32LE(2), bitmap.length);
    assert.equal(bitmap.readUInt16LE(28), 24);
    assert.deepEqual([...bitmap.subarray(54)], [0, 255, 0, 0, 0, 0, 255, 0]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("production installer and uninstaller includes compile with the page hooks", {
  skip: process.platform !== "win32",
}, async (t) => {
  const compiler = await resolveNsisCompiler();
  if (!fs.existsSync(compiler.path)) {
    t.skip(`NSIS compiler is unavailable: ${compiler.path}`);
    return;
  }

  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-nsis-"));
  try {
    const nsisResourcesRoot = prepareNsisStdUtilsResources(path.join(directory, "nsis-resources"));
    const nsisPluginDirectory = path.join(nsisResourcesRoot, "plugins", "x86-unicode");
    assert.ok(fs.existsSync(path.join(nsisPluginDirectory, "StdUtils.dll")));
    assert.equal(fs.existsSync(path.join(nsisPluginDirectory, "System.dll")), false);

    for (const uninstaller of [false, true]) {
      const result = spawnSync(compiler.path, [
        "/V2",
        `/DTEST_NSIS_PLUGIN_DIR=${nsisPluginDirectory}`,
        `/X!addincludedir ${path.join(repoRoot, "desktop-app/node_modules/app-builder-lib/templates/nsis/include")}`,
        `/DBUILD_RESOURCES_DIR=${path.join(repoRoot, "desktop-app", "build")}`,
        `/DOUTPUT_DIR=${directory}`,
        ...(uninstaller ? ["/DBUILD_UNINSTALLER"] : []),
        path.join(repoRoot, "scripts", "desktop", "installer-showcase-integration.nsi"),
      ], { encoding: "utf8", env: compiler.env, windowsHide: true, timeout: 30000 });
      assert.equal(result.status, 0, `${result.error || ""}\n${result.stdout}\n${result.stderr}`);
      assert.ok(fs.statSync(path.join(directory, "installer-integration-check.exe")).size > 0);
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("showcase rasterizes to an opaque high-resolution Windows bitmap", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-showcase-"));
  try {
    await generateShowcase(directory);
    const content = new Set();
    for (let index = 0; index < installerSlides.length; index++) {
      const name = index === 0 ? "installer-showcase" : `installer-showcase-${index}`;
      const bytes = fs.readFileSync(path.join(directory, `${name}.bmp`));
      assert.equal(bytes.readInt32LE(18), 1800);
      assert.equal(bytes.readInt32LE(22), 720);
      content.add(bytes.toString("base64"));
      assert.match(renderInstallerSlide(installerSlides[index], index), new RegExp(`${index + 1} of 4`));
    }
    assert.equal(content.size, 4, "every slide must contain distinct artwork");
    const bitmap = fs.readFileSync(path.join(directory, "installer-showcase.bmp"));
    assert.equal(bitmap.readInt32LE(18), 1800);
    assert.equal(bitmap.readInt32LE(22), 720);
    assert.equal(bitmap.readUInt16LE(28), 24);
    assert.equal(bitmap.readUInt32LE(30), 0, "uncompressed Windows DIB");
    assert.equal(bitmap.length, 54 + 1800 * 720 * 3);
    assert.ok(new Set(bitmap.subarray(54)).size > 100, "artwork is not blank");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
