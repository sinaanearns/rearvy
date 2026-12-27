import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { apiAnythingPackageDir } from "./child";
import { parseWebApiSite, type WebApiSite } from "./spec";

export type BundledWebApiSite = {
  spec: WebApiSite;
  /** The site's notes (<site>.md beside its spec): caveats, arg formats, login advice. */
  notes: string | null;
};

let cached: Promise<Map<string, BundledWebApiSite>> | null = null;

async function readBundledSites(sitesDir: string): Promise<Map<string, BundledWebApiSite>> {
  const sites = new Map<string, BundledWebApiSite>();
  let files: string[];
  try {
    files = await readdir(sitesDir);
  } catch {
    return sites;
  }
  for (const file of files.filter((name) => name.endsWith(".json")).sort()) {
    try {
      const spec = parseWebApiSite(JSON.parse(await readFile(path.join(sitesDir, file), "utf8")));
      const notes = await readFile(path.join(sitesDir, file.replace(/\.json$/, ".md")), "utf8").catch(() => null);
      sites.set(spec.name, { spec, notes: notes?.trim() || null });
    } catch {
      // A spec this version cannot read is skipped, never half-loaded.
    }
  }
  return sites;
}

/** The sites shipped with the vendored package, read once per process. */
export function loadBundledWebApiSites(sitesDir?: string): Promise<Map<string, BundledWebApiSite>> {
  if (sitesDir) return readBundledSites(sitesDir);
  if (!cached) {
    cached = (async () => {
      try {
        return await readBundledSites(path.join(apiAnythingPackageDir(), "sites"));
      } catch {
        return new Map();
      }
    })();
  }
  return cached;
}
