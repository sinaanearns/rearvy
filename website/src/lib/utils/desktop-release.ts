import fs from "node:fs";
import path from "node:path";

/**
 * `latest-mac.json` is staged into `public/downloads` only by a successful
 * signed macOS release (`scripts/create-github-release.mjs`). Until it exists
 * there is no macOS asset on GitHub, so the site must not link to one.
 *
 * Server-only: call it from server components or route handlers.
 */
export function isMacInstallerPublished(cwd = process.cwd()): boolean {
  return [
    path.join(cwd, "public", "downloads", "latest-mac.json"),
    path.join(cwd, "website", "public", "downloads", "latest-mac.json"),
  ].some((candidate) => fs.existsSync(candidate));
}
