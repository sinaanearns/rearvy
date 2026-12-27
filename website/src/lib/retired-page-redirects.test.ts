import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";

test("retired page links redirect in both hosted and packaged desktop builds", () => {
  const expected = new Map([
    ["/creative-studio", "/chat/new"],
    ["/marketplace", "/chat/new"],
    ["/terminal", "/chat/new"],
    ["/business/claim", "/login"],
    ["/business/register", "/login"],
    ["/business/signup", "/login"],
    ["/mingle", "/glims"],
  ]);

  for (const desktop of ["", "true"]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "-e", `
      (async () => {
        const loaded = await import('./next.config.ts');
        const config = loaded.default.default ?? loaded.default;
        console.log(JSON.stringify(await config.redirects()));
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `], {
      cwd: path.resolve(import.meta.dirname, "../.."),
      env: { ...process.env, NEXT_PUBLIC_DESKTOP_BUILD: desktop, VERCEL: "" },
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const redirects = JSON.parse(result.stdout.trim()) as Array<{
      source: string;
      destination: string;
      permanent: boolean;
    }>;
    for (const [source, destination] of expected) {
      const match = redirects.find((redirect) => redirect.source === source);
      assert.ok(match, `${source} must redirect in desktop=${desktop || "false"}`);
      assert.equal(match.destination, destination);
      assert.equal(match.permanent, false);
    }
  }
});
