// Opt-in integration exercise. Requires the configured planning service.
// Only a color and a reusable motif are sent with these fictional briefs.
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path");
const { direct } = require("../src/lib/motion/director.ts");
const { brief } = require("../src/lib/motion/brief.ts");
const {
  storyboard,
  referenceMotif,
} = require("../src/lib/motion/storyboard.ts");
const {
  queueExport,
  listExports,
  downloadExport,
  renderer,
} = require("../src/lib/motion/export-store.ts");
const { createCanvas, loadImage } = require("@napi-rs/canvas");
const prompts = [
  '/motion Rearvy Three Moves SaaS promo silent 12s. Recruiters need to shortlist applicants. Exactly three shots. Start on a gold flow of three steps, then linked panels for scoring and review, then kinetic type "Hire smarter". No puzzle, laptop or countdown.',
  '/motion Rearvy Three Moves SaaS promo silent 10s. Replace the entire story with invoice tracking. Exactly two shots. Start on a cyan graph saying "Invoices paid" with value "8 of 10". End with a laptop showing "Rearvy", "2 PENDING", "REVIEW". No puzzle or hiring.',
];
async function main() {
  const file = path.resolve(process.argv[2]);
  const img = await loadImage(file);
  const thumb = createCanvas(32, 32),
    ctx = thumb.getContext("2d");
  ctx.drawImage(img, 0, 0, 32, 32);
  const color =
    "#" +
    Buffer.from(ctx.getImageData(12, 12, 1, 1).data.slice(0, 3)).toString(
      "hex",
    );
  const materials = [{ motif: referenceMotif(path.basename(file)), color }];
  const root = fs.mkdtempSync(
    path.join(path.resolve(process.argv[3]), "Prompt-test-"),
  );
  console.log(root);
  process.env.REARVY_MOTION_STORAGE = path.join(root, "jobs");
  const browser = renderer();
  assert.ok(browser);
  let previous;
  for (const [i, prompt] of prompts.entries()) {
    const settings = brief(prompt);
    const design = await direct({
      prompt,
      ratio: settings.ratio,
      duration: settings.duration,
      previous,
      redesign: !!previous,
      materials,
      frames: [],
    });
    previous = storyboard.parse(design);
    console.log(
      design.shots.map((s) => [s.visual, s.title, s.rows, s.seconds, s.accent]),
    );
    assert.deepEqual(
      design.shots.map((s) => s.visual),
      i ? ["graph", "laptop"] : ["flow", "panels", "type"],
    );
    assert.equal(
      i ? design.shots[0].title : design.shots.at(-1).title,
      i ? "Invoices paid" : "Hire smarter",
    );
    const body = new FormData();
    body.set(
      "plan",
      JSON.stringify({
        settings,
        design,
        style: { ratio: "16:9", tempo: 1, cuts: [], color },
      }),
    );
    const uid = "illustrated-review";
    const job = await queueExport(uid, body, browser);
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 500));
      const status = (await listExports(uid)).find((s) => s.id === job.id);
      if (status?.state === "failed") throw Error(status.error);
      if (status?.state === "ready") break;
    }
    const response = await downloadExport(uid, job.id);
    assert.ok(response);
    fs.writeFileSync(
      path.join(root, "take-" + (i + 1) + ".mp4"),
      Buffer.from(await response.arrayBuffer()),
    );
  }
  console.log("Both prompt-driven renders passed");
}
main().catch((e) => {
  console.error(e.message.slice(0, 400));
  process.exitCode = 1;
});
