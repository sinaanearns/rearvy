// Run from website with the original 16:9 artwork as the first argument.
// Exercise the real studio in isolation. Only the HTML host is supplied here.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { build } = require("esbuild");

async function main() {
  const input = path.resolve(process.argv[2]);
  const opener = process.argv.includes("--opener");
  assert.ok(fs.statSync(input).isFile());
  const bundle = await build({
    stdin: {
      contents: `
        import {createRoot} from 'react-dom/client';
        import {MotionStudio} from './src/components/chat/motion-studio';
        createRoot(document.getElementById('studio')).render(
          <MotionStudio job={{text:"/motion sample three-moves silent ${opener ? "4s" : ""}",files:[],id:"review",session:"local"}}
            checking={false} close={()=>{}} />
        );
      `,
      loader: "tsx",
      resolveDir: process.cwd(),
    },
    platform: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
    jsx: "automatic",
    bundle: true,
    write: false,
    tsconfig: "tsconfig.json",
  });
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const host = "http://localhost:3000/studio-check";
    await page.route("**/*", (r) => {
      if (r.request().url() === host)
        return r.fulfill({
          contentType: "text/html",
          body: '<!doctype html><div id="studio"></div>',
        });
      errors.push("Unexpected network request");
      return r.abort();
    });
    await page.goto(host);
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    await page.locator('input[accept="image/*,video/*"]').setInputFiles(input);
    await page.getByRole("button", { name: "Design animation" }).click();
    const canvas = page.getByLabel("Storyboard preview");
    await page.waitForFunction(
      () => document.querySelector("canvas")?.width === 1440,
    );
    assert.ok(await canvas.isVisible());
    assert.equal(await page.locator("details").count(), opener ? 1 : 5);
    assert.equal(
      await page.getByLabel("Scene 1 title").inputValue(),
      "Think three moves ahead.",
    );
    assert.equal(
      await page.getByLabel("Mute", { exact: true }).isChecked(),
      true,
    );
    await page.getByRole("button", { name: "Render MP4" }).click();
    const download = page.getByRole("link", { name: "Download MP4" });
    await Promise.race([
      download.waitFor({ timeout: 150000 }),
      page.getByRole("alert").waitFor({ timeout: 150000 }),
    ]);
    if (await page.getByRole("alert").isVisible())
      throw Error(await page.getByRole("alert").innerText());
    await page.waitForFunction(
      () => document.querySelector("video")?.readyState >= 1,
    );
    const meta = await page
      .locator("video")
      .evaluate((v) => [v.videoWidth, v.videoHeight, v.duration]);
    assert.deepEqual(meta, opener ? [1440, 810, 4] : [1920, 1080, 21]);
    if (process.argv[3] && process.argv[3] !== "--opener") {
      const target = path.resolve(process.argv[3]);
      assert.ok(!fs.existsSync(target), "Choose a new output path.");
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        download.click(),
      ]);
      await file.saveAs(target);
    }
    await page
      .getByLabel("Creative direction")
      .fill(
        "/motion Rearvy Three Moves SaaS promo silent 12s. Replace this with an invoice reminder, no puzzle.",
      );
    await page.getByRole("button", { name: "Design animation" }).waitFor();
    assert.ok(
      await page.getByRole("button", { name: "Render MP4" }).isDisabled(),
    );
    assert.equal(await page.locator("details,video").count(), 0);
    assert.equal(await download.count(), 0);
    assert.equal(
      await page.locator('input[placeholder="Auto"]').inputValue(),
      "12",
    );
    assert.deepEqual(errors, []);
    console.log("Passed illustrated studio, local-only design and MP4", meta);
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e.message.slice(0, 500));
  process.exitCode = 1;
});
