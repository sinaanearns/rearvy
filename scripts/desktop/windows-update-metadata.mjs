import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import yaml from "js-yaml";

function readManifest(source, installerPath, expectedVersion) {
  const manifest = yaml.load(source);
  const installerName = path.basename(installerPath);

  if (
    !manifest ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    manifest.version !== expectedVersion ||
    manifest.path !== installerName ||
    !Array.isArray(manifest.files) ||
    manifest.files.length !== 1 ||
    manifest.files[0]?.url !== installerName ||
    typeof manifest.files[0]?.sha512 !== "string" ||
    !Number.isSafeInteger(manifest.files[0]?.size) ||
    typeof manifest.sha512 !== "string" ||
    manifest.sha512 !== manifest.files[0].sha512
  ) {
    throw new Error(`Invalid Windows update metadata for ${installerName} v${expectedVersion}.`);
  }

  return manifest;
}

export async function getWindowsInstallerIntegrity(installerPath) {
  const installerStat = await stat(installerPath);
  if (!installerStat.isFile() || installerStat.size === 0) {
    throw new Error(`Windows installer is missing or empty: ${installerPath}`);
  }

  const hash = createHash("sha512");
  for await (const chunk of createReadStream(installerPath)) {
    hash.update(chunk);
  }

  return { sha512: hash.digest("base64"), size: installerStat.size };
}

export async function refreshWindowsUpdateMetadata(installerPath, metadataPath, expectedVersion) {
  const manifest = readManifest(await readFile(metadataPath, "utf8"), installerPath, expectedVersion);
  const integrity = await getWindowsInstallerIntegrity(installerPath);

  manifest.files[0].sha512 = integrity.sha512;
  manifest.files[0].size = integrity.size;
  manifest.sha512 = integrity.sha512;
  await writeFile(metadataPath, yaml.dump(manifest, { lineWidth: -1 }), "utf8");
  return integrity;
}

export async function verifyWindowsUpdateMetadata(installerPath, metadataPath, expectedVersion) {
  const manifest = readManifest(await readFile(metadataPath, "utf8"), installerPath, expectedVersion);
  const integrity = await getWindowsInstallerIntegrity(installerPath);

  if (manifest.sha512 !== integrity.sha512 || manifest.files[0].size !== integrity.size) {
    throw new Error(
      `Windows update metadata does not match ${path.basename(installerPath)}. ` +
        "Regenerate latest.yml after the final installer signing step."
    );
  }

  return integrity;
}
