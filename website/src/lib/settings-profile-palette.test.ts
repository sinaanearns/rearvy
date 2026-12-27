import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const settingsAndProfileSurfaces = [
  new URL("../app/(dashboard)/settings/page.tsx", import.meta.url),
  new URL("../app/(dashboard)/profile/page.tsx", import.meta.url),
  new URL("../app/(dashboard)/users/[userId]/page.tsx", import.meta.url),
  new URL("../components/profile/profile-empty-state.tsx", import.meta.url),
  new URL("../components/developer/developer-api-keys-panel.tsx", import.meta.url),
] as const;

const coolBlueSurfacePattern =
  /\b(?:blue|cyan|indigo|sky)-\d+\b|\bslate-950\b|#020617\b|rgba\(\s*(?:59\s*,\s*130\s*,\s*246|99\s*,\s*102\s*,\s*241|105\s*,\s*215\s*,\s*255)/i;

test("settings and profile surfaces stay on the neutral Rearvy palette", async () => {
  const sources = await Promise.all(
    settingsAndProfileSurfaces.map(async (file) => ({
      file,
      source: await readFile(file, "utf8"),
    }))
  );

  for (const { file, source } of sources) {
    assert.doesNotMatch(source, coolBlueSurfacePattern, file.pathname);
  }
});
