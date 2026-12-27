#!/usr/bin/env node
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { getWindowsInstallerIntegrity, verifyWindowsUpdateMetadata } from "./desktop/windows-update-metadata.mjs";

const DEFAULT_OWNER = "sinaanearns";
const DEFAULT_REPO = "rearvy-desktop-releases";
const PRIVATE_SOURCE_REPO = "sinaanearns/rearvy";
const OWNER = process.env.REARVY_RELEASE_GITHUB_OWNER || process.env.GITHUB_OWNER || DEFAULT_OWNER;
const REPO = process.env.REARVY_RELEASE_GITHUB_REPO || process.env.GITHUB_REPO || DEFAULT_REPO;
const TOKEN = process.env.GITHUB_TOKEN || process.env.DESKTOP_RELEASE_TOKEN;
const rootDir = process.cwd();
const websiteDownloadsDir = path.resolve(rootDir, "website/public/downloads");
const legacyDownloadsDir = path.resolve(rootDir, "public/downloads");
const desktopReleaseDir = path.resolve(rootDir, "desktop-release");
const allowSameVersionRelease = process.env.REARVY_ALLOW_SAME_VERSION_RELEASE === "true";
const releaseArgs = new Set(process.argv.slice(2));
const isDryRun = releaseArgs.has("--dry-run");
const releasePlatform = releaseArgs.has("--mac")
  ? "mac"
  : releaseArgs.has("--win")
    ? "windows"
    : process.env.REARVY_DESKTOP_PLATFORM === "mac"
      ? "mac"
      : "windows";
const PLATFORM_RELEASES = {
  windows: {
    latestJsonNames: ["latest-windows.json", "latest.json"],
    stableInstallerName: "RearvyUserSetup-x64.exe",
    versionedInstallerName: (version) => `RearvyUserSetup-x64-${version}.exe`,
    artifactExtensions: [".exe"],
    companionNames: (installerName, latest) => [
      `${installerName}.blockmap`,
      latest?.blockmapFile,
      latest?.versionedBlockmapFile,
      "latest.yml",
      "latest.yaml",
      ...(Array.isArray(latest?.releaseMetadataFiles) ? latest.releaseMetadataFiles : []),
    ],
    latestJsonUploadNames: ["latest.json", "latest-windows.json"],
    publicDownloadEnvKey: "NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL",
  },
  mac: {
    latestJsonNames: ["latest-mac.json"],
    stableInstallerName: "Rearvy-mac-universal.dmg",
    versionedInstallerName: (version) => `Rearvy-mac-universal-${version}.dmg`,
    artifactExtensions: [".dmg", ".zip"],
    companionNames: (_installerName, latest) => [
      latest?.companionFile,
      latest?.versionedCompanionFile,
      "latest-mac.yml",
      "latest-mac.yaml",
      ...(Array.isArray(latest?.releaseMetadataFiles) ? latest.releaseMetadataFiles : []),
    ],
    latestJsonUploadNames: ["latest-mac.json"],
    publicDownloadEnvKey: "NEXT_PUBLIC_MAC_DOWNLOAD_URL",
  },
};
const platformRelease = PLATFORM_RELEASES[releasePlatform];
const MAX_GITHUB_ATTEMPTS = 5;
const RETRYABLE_GITHUB_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN or DESKTOP_RELEASE_TOKEN environment variable. In GitHub Actions this is sourced from the DESKTOP_RELEASE_TOKENS secret.");
  process.exit(1);
}

if (`${OWNER}/${REPO}`.toLowerCase() === PRIVATE_SOURCE_REPO && process.env.REARVY_ALLOW_SOURCE_REPO_RELEASES !== "true") {
  console.error(
    `Refusing to publish desktop update artifacts to private source repo ${PRIVATE_SOURCE_REPO}. ` +
      `Set REARVY_RELEASE_GITHUB_REPO=${DEFAULT_REPO}, or set REARVY_ALLOW_SOURCE_REPO_RELEASES=true only for an intentional one-off.`
  );
  process.exit(1);
}

function readJson(filePath) {
  if (!fs.existsSync(filePath)) {
    return null;
  }

  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function readLatestJson() {
  for (const fileName of platformRelease.latestJsonNames) {
    for (const downloadsDir of [websiteDownloadsDir, legacyDownloadsDir]) {
      const filePath = path.join(downloadsDir, fileName);
      const latest = readJson(filePath);
      if (latest) {
        return { latest, filePath };
      }
    }
  }

  return { latest: null, filePath: null };
}

function readPackageVersion() {
  const pkg = readJson(path.resolve(rootDir, "package.json"));
  return pkg?.version || null;
}

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function fetchWithRetry(url, options, label, okStatuses = []) {
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_GITHUB_ATTEMPTS; attempt += 1) {
    let res;

    try {
      res = await fetch(url, options);
    } catch (error) {
      lastError = error;
      if (attempt === MAX_GITHUB_ATTEMPTS) {
        throw error;
      }
    }

    if (res && (res.ok || okStatuses.includes(res.status))) {
      return res;
    }

    if (res) {
      const text = await res.text();
      lastError = new Error(`${label} failed: ${res.status} ${text}`);

      if (!RETRYABLE_GITHUB_STATUSES.has(res.status) || attempt === MAX_GITHUB_ATTEMPTS) {
        throw lastError;
      }

      console.warn(`${label} failed with GitHub ${res.status}; retrying (${attempt}/${MAX_GITHUB_ATTEMPTS})...`);
    }

    await sleep(Math.min(1000 * 2 ** attempt, 10000));
  }

  throw lastError || new Error(`${label} failed after ${MAX_GITHUB_ATTEMPTS} attempts.`);
}

function listDesktopReleaseFiles() {
  if (!fs.existsSync(desktopReleaseDir)) {
    return [];
  }

  const files = [];

  for (const entry of fs.readdirSync(desktopReleaseDir, { withFileTypes: true })) {
    const entryPath = path.join(desktopReleaseDir, entry.name);

    if (entry.isFile()) {
      files.push(entryPath);
      continue;
    }

    if (!entry.isDirectory() || entry.name === "win-unpacked") {
      continue;
    }

    for (const child of fs.readdirSync(entryPath, { withFileTypes: true })) {
      if (child.isFile()) {
        files.push(path.join(entryPath, child.name));
      }
    }
  }

  return files;
}

function findCurrentInstaller(version, latest) {
  if (latest?.version && latest.version !== version) {
    throw new Error(`Latest ${releasePlatform} metadata version ${latest.version} does not match package version ${version}. Rebuild the desktop installer first.`);
  }

  const versionedFile = latest?.versionedFile || platformRelease.versionedInstallerName(version);
  const stableFile = latest?.file || platformRelease.stableInstallerName;

  const searchPaths = [
    websiteDownloadsDir,
    legacyDownloadsDir,
    desktopReleaseDir,
  ];

  const candidates = [];

  // 1. Check direct versioned file paths
  for (const dir of searchPaths) {
    const p = path.join(dir, versionedFile);
    if (fs.existsSync(p)) candidates.push(p);
  }

  // 2. Scan for any files matching version and extension
  for (const filePath of listDesktopReleaseFiles()) {
    const fileName = path.basename(filePath);
    const hasExtension = platformRelease.artifactExtensions.some((ext) =>
      fileName.toLowerCase().endsWith(ext.toLowerCase())
    );
    if (hasExtension && fileName.includes(version)) {
      candidates.push(filePath);
    }
  }

  // 3. Fallback to stable names if they match the version (less likely)
  for (const dir of searchPaths) {
    const p = path.join(dir, stableFile);
    if (fs.existsSync(p)) candidates.push(p);
  }

  if (candidates.length === 0) {
    throw new Error(`Cannot find current-version installer for ${version} in ${releasePlatform}.`);
  }

  // Sort by MTime to get the most recent build
  return candidates.sort((a, b) => {
    try {
      return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
    } catch {
      return 0;
    }
  })[0];
}

function findStableInstallerAsset(installerPath, latest) {
  const stableFile = latest?.file || platformRelease.stableInstallerName;

  if (path.basename(installerPath) === stableFile) {
    return null;
  }

  const candidatePaths = [
    path.join(websiteDownloadsDir, stableFile),
    path.join(legacyDownloadsDir, stableFile),
    path.join(desktopReleaseDir, stableFile),
  ];

  return candidatePaths.find(
    (candidate) => fs.existsSync(candidate) && path.resolve(candidate) !== path.resolve(installerPath)
  ) || null;
}

function findCompanionAssets(installerPath, latestJsonPath, latest) {
  const assetMap = new Map();
  const installerDir = path.dirname(installerPath);
  const candidateNames = platformRelease.companionNames(path.basename(installerPath), latest).filter(Boolean);

  for (const fileName of candidateNames) {
    for (const baseDir of [installerDir, websiteDownloadsDir, legacyDownloadsDir]) {
      const candidatePath = path.join(baseDir, fileName);
      if (fs.existsSync(candidatePath) && candidatePath !== installerPath) {
        assetMap.set(path.basename(candidatePath), candidatePath);
      }
    }
  }

  if (latestJsonPath && fs.existsSync(latestJsonPath)) {
    assetMap.set(path.basename(latestJsonPath), latestJsonPath);
  }

  for (const fileName of platformRelease.latestJsonUploadNames) {
    for (const baseDir of [websiteDownloadsDir, legacyDownloadsDir]) {
      const candidatePath = path.join(baseDir, fileName);
      if (fs.existsSync(candidatePath)) {
        assetMap.set(fileName, candidatePath);
        break;
      }
    }
  }

  return Array.from(assetMap.values());
}

function githubAssetUrl(tag, filePath) {
  return `https://github.com/${OWNER}/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(path.basename(filePath))}`;
}

function githubLatestAssetUrl(fileName) {
  return `https://github.com/${OWNER}/${REPO}/releases/latest/download/${encodeURIComponent(fileName)}`;
}

function githubHeaders(extraHeaders = {}) {
  return {
    Authorization: `token ${TOKEN}`,
    Accept: "application/vnd.github+json",
    "User-Agent": `${REPO}-release-script`,
    ...extraHeaders,
  };
}

async function ensureReleaseRepoInitialized() {
  const repoUrl = `https://api.github.com/repos/${OWNER}/${REPO}`;
  const repoRes = await fetchWithRetry(
    repoUrl,
    {
      headers: githubHeaders(),
    },
    "Get release repo"
  );
  const repo = await repoRes.json();
  const defaultBranch = repo.default_branch || "main";

  const commitsUrl = `https://api.github.com/repos/${OWNER}/${REPO}/commits?per_page=1`;
  const commitsRes = await fetchWithRetry(
    commitsUrl,
    {
      headers: githubHeaders(),
    },
    "List release repo commits",
    [409]
  );

  if (commitsRes.status !== 409) {
    return;
  }

  console.log(`Release repo ${OWNER}/${REPO} is empty; creating initial README.md on ${defaultBranch}...`);
  const readmeBody = [
    "# Rearvy Desktop Releases",
    "",
    "Public release artifacts for Rearvy Desktop.",
    "",
  ].join("\n");

  await fetchWithRetry(
    `https://api.github.com/repos/${OWNER}/${REPO}/contents/README.md`,
    {
      method: "PUT",
      headers: githubHeaders({
        "Content-Type": "application/json",
      }),
      body: JSON.stringify({
        message: "Initialize desktop release repository",
        content: Buffer.from(readmeBody, "utf8").toString("base64"),
        branch: defaultBranch,
      }),
    },
    "Initialize release repo"
  );
}

async function createRelease(tag) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/releases`;
  const body = {
    tag_name: tag,
    name: tag,
    body: `Automated release ${tag}`,
    // Keep the previous release available as "latest" until every new asset
    // has uploaded successfully. A failed upload leaves a resumable draft.
    draft: true,
    prerelease: false,
  };

  let res;
  try {
    res = await fetchWithRetry(
      url,
      {
        method: "POST",
        headers: {
          ...githubHeaders(),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      "Create release"
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes("Resource not accessible by personal access token") || message.includes("Create release failed: 403")) {
      throw new Error(
        `Create release failed because the token cannot write releases in ${OWNER}/${REPO}. ` +
          `Recreate the DESKTOP_RELEASE_TOKENS secret with Repository permissions > Contents: Read and write for ${OWNER}/${REPO}, ` +
          "approve the fine-grained token in the organization if GitHub asks for approval, then update the secret in the source repo."
      );
    }

    throw error;
  }
  return res.json();
}

async function publishDraftRelease(releaseId) {
  const res = await fetchWithRetry(
    `https://api.github.com/repos/${OWNER}/${REPO}/releases/${releaseId}`,
    {
      method: "PATCH",
      headers: githubHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ draft: false }),
    },
    "Publish release"
  );
  return res.json();
}

async function getReleaseByTag(tag) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/releases/tags/${encodeURIComponent(tag)}`;
  const res = await fetchWithRetry(
    url,
    {
      headers: {
        ...githubHeaders(),
      },
    },
    "Get release",
    [404]
  );

  if (res.status === 404) {
    // GitHub's tag endpoint only returns published releases. Search the
    // authenticated release listing for a draft left by an interrupted upload.
    for (let page = 1; ; page += 1) {
      const listRes = await fetchWithRetry(
        `https://api.github.com/repos/${OWNER}/${REPO}/releases?per_page=100&page=${page}`,
        { headers: githubHeaders() },
        "List releases"
      );
      const releases = await listRes.json();
      if (!Array.isArray(releases)) throw new Error("Unexpected GitHub releases response.");
      const draft = releases.find((candidate) => candidate.draft && candidate.tag_name === tag);
      if (draft) return draft;
      if (releases.length < 100) return null;
    }
  }

  return res.json();
}

async function getLatestRelease() {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`;
  const res = await fetchWithRetry(
    url,
    {
      headers: {
        ...githubHeaders(),
      },
    },
    "Get latest release",
    [404]
  );

  if (res.status === 404) return null;

  return res.json();
}

async function assertReleaseVersionCanUpdate(tag, assetNamesToUpload = []) {
  if (allowSameVersionRelease) {
    console.warn(
      `REARVY_ALLOW_SAME_VERSION_RELEASE=true; continuing with ${tag}. Electron auto-updates will not install same-version builds.`
    );
    return;
  }

  const latestRelease = await getLatestRelease();
  if (latestRelease?.tag_name !== tag) {
    return;
  }

  const existingAssetNames = new Set(
    Array.isArray(latestRelease.assets) ? latestRelease.assets.map((asset) => asset.name) : []
  );
  const missingAssetNames = assetNamesToUpload.filter((assetName) => !existingAssetNames.has(assetName));
  if (missingAssetNames.length > 0) {
    console.log(
      `Latest desktop release is already ${tag}, but ${releasePlatform} assets are missing there: ${missingAssetNames.join(", ")}. Continuing so the platform can be added.`
    );
    return;
  }

  throw new Error(
    `Latest desktop release is already ${tag}. Bump package.json, website/package.json, and desktop-app/package.json before publishing; Electron auto-updates ignore same-version builds. ` +
      "Set REARVY_ALLOW_SAME_VERSION_RELEASE=true only for a deliberate asset repair."
  );
}

async function deleteAsset(assetId) {
  const url = `https://api.github.com/repos/${OWNER}/${REPO}/releases/assets/${assetId}`;
  await fetchWithRetry(
    url,
    {
      method: "DELETE",
      headers: {
        ...githubHeaders(),
      },
    },
    "Delete asset",
    [404]
  );
}

async function removeExistingReleaseAsset(release, fileName) {
  const existing = Array.isArray(release.assets)
    ? release.assets.find((asset) => asset.name === fileName)
    : null;

  if (existing) {
    console.log(`Removing existing release asset ${fileName}...`);
    await deleteAsset(existing.id);
  }
}

function uploadAsset(uploadUrl, filename) {
  const escaped = encodeURIComponent(path.basename(filename));
  const url = uploadUrl.replace(/\{.*\}$/, "") + `?name=${escaped}`;
  const curlBin = process.platform === "win32" ? "curl.exe" : "curl";

  execFileSync(
    curlBin,
    [
      "--fail-with-body",
      "--silent",
      "--show-error",
      "--retry",
      "5",
      "--retry-delay",
      "2",
      "--retry-all-errors",
      "--http1.1",
      "--location",
      "--request",
      "POST",
      "--header",
      `Authorization: token ${TOKEN}`,
      "--header",
      "Expect:",
      "--header",
      "Content-Type: application/octet-stream",
      "--header",
      "Accept: application/vnd.github+json",
      "--header",
      `User-Agent: ${REPO}-release-script`,
      "--expect100-timeout",
      "0",
      "--data-binary",
      `@${filename}`,
      url,
    ],
    { stdio: "pipe" }
  );
}

function writeLatestJsonCopies(latest) {
  for (const downloadsDir of [websiteDownloadsDir, legacyDownloadsDir]) {
    if (!fs.existsSync(downloadsDir)) {
      continue;
    }

    for (const fileName of platformRelease.latestJsonUploadNames) {
      fs.writeFileSync(path.join(downloadsDir, fileName), `${JSON.stringify(latest, null, 2)}\n`);
    }
  }
}

async function main() {
  if (isDryRun) {
    console.log("--- DRY RUN MODE --- (No changes will be made to GitHub)");
  }

  const { latest, filePath: latestJsonPath } = readLatestJson();
  const version = readPackageVersion() || latest?.version;
  if (!version) {
    throw new Error("Cannot determine current package version.");
  }

  const tag = `v${version}`;
  const installerPath = findCurrentInstaller(version, latest);
  const installerSizeMb = Math.round(fs.statSync(installerPath).size / 1024 / 1024);
  const installerAssetUrl = githubAssetUrl(tag, installerPath);
  const stableFile = latest?.file || platformRelease.stableInstallerName;
  const stableInstallerAsset = findStableInstallerAsset(installerPath, latest);
  const installerDownloadUrl =
    path.basename(installerPath) === stableFile || stableInstallerAsset
      ? githubLatestAssetUrl(stableFile)
      : installerAssetUrl;

  console.log(`Publishing ${releasePlatform} installer from ${installerPath} (${installerSizeMb} MB)`);

  const latestForUpload = latest
    ? {
        ...latest,
        url: installerDownloadUrl,
        githubRelease: `https://github.com/${OWNER}/${REPO}/releases/tag/${encodeURIComponent(tag)}`,
      }
    : null;

  const companionAssets = findCompanionAssets(installerPath, latestJsonPath, latestForUpload);
  const assetsToUpload = [installerPath, stableInstallerAsset, ...companionAssets]
    .filter(Boolean)
    .filter((filePath, index, all) => all.findIndex((candidate) => path.basename(candidate) === path.basename(filePath)) === index);

  if (releasePlatform === "windows") {
    const versionedPath = assetsToUpload.find((assetPath) =>
      path.basename(assetPath) === platformRelease.versionedInstallerName(version)
    );
    const stablePath = assetsToUpload.find((assetPath) => path.basename(assetPath) === stableFile);
    const metadataPath = assetsToUpload.find((assetPath) => path.basename(assetPath) === "latest.yml");
    if (!versionedPath || !stablePath || !metadataPath) {
      throw new Error("Windows release needs matching versioned and stable installers plus latest.yml before publication.");
    }
    const versionedIntegrity = await verifyWindowsUpdateMetadata(versionedPath, metadataPath, version);
    const stableIntegrity = await getWindowsInstallerIntegrity(stablePath);
    if (versionedIntegrity.sha512 !== stableIntegrity.sha512) {
      throw new Error("Stable and versioned Windows installer assets differ; refusing to publish mismatched downloads.");
    }
  }

  if (latestForUpload && !isDryRun) {
    writeLatestJsonCopies(latestForUpload);
  }

  console.log(`Looking up GitHub release ${tag} on ${OWNER}/${REPO}...`);
  if (!isDryRun) {
    await ensureReleaseRepoInitialized();
    await assertReleaseVersionCanUpdate(tag, assetsToUpload.map((assetPath) => path.basename(assetPath)));
  }

  let release = await getReleaseByTag(tag);
  if (!release) {
    console.log(`Creating GitHub release ${tag} on ${OWNER}/${REPO}...`);
    if (!isDryRun) {
      release = await createRelease(tag);
    } else {
      release = { id: "DRY_RUN_ID", upload_url: "https://example.com/upload{?name,label}" };
    }
  }
  console.log(`Release ready: id=${release.id}`);

  for (const assetPath of assetsToUpload) {
    const fileName = path.basename(assetPath);
    if (!isDryRun) {
      await removeExistingReleaseAsset(release, fileName);
      console.log(`Uploading asset ${fileName}...`);
      uploadAsset(release.upload_url, assetPath);
      console.log("Uploaded asset:", githubAssetUrl(tag, assetPath));
    } else {
      console.log(`[DRY RUN] Would upload asset ${fileName} to ${githubAssetUrl(tag, assetPath)}`);
    }
  }

  if (!isDryRun && release.draft) {
    await publishDraftRelease(release.id);
    console.log(`Published ${tag} after all ${releasePlatform} assets uploaded.`);
  }

  console.log("Done. Add the following Vercel env var and redeploy:");
  console.log(`Key: ${platformRelease.publicDownloadEnvKey}`);
  console.log(`Value: ${installerDownloadUrl}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
