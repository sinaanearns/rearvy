import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const websiteRoot = process.cwd();

async function readWebsiteSource(...segments: string[]) {
  return readFile(path.join(websiteRoot, ...segments), "utf8");
}

test("mission copy distinguishes verified progress from estimates", async () => {
  const source = await readWebsiteSource(
    "src",
    "components",
    "work",
    "autonomous-agent-page.tsx"
  );

  assert.match(source, /Outcomes and verified progress stay separate from estimates\./);
});

test("mission copy makes the external-action approval boundary explicit", async () => {
  const source = await readWebsiteSource(
    "src",
    "components",
    "work",
    "mission-setup-form.tsx"
  );

  assert.match(
    source,
    /Writes,\s+publishing, and financial actions require exact approval\./
  );
  assert.match(source, /Destructive,\s+credential, and administrative actions are denied\./);
});
