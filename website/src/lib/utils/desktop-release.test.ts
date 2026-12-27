import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { isMacInstallerPublished } from "./desktop-release";

test("isMacInstallerPublished is false until latest-mac.json is staged", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "rearvy-mac-release-"));
  try {
    assert.equal(isMacInstallerPublished(root), false);

    const downloads = path.join(root, "public", "downloads");
    fs.mkdirSync(downloads, { recursive: true });
    fs.writeFileSync(path.join(downloads, "latest-mac.json"), "{}");
    assert.equal(isMacInstallerPublished(root), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
