import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { brief } from "./brief";
import {
  queueExport,
  changeExport,
  downloadExport,
  listExports,
  renderer,
} from "./export-store";

const plan = {
  settings: brief('make a video for "Rearvy" 2s'),
  style: { ratio: "9:16", color: "#647cf5", tempo: 1, cuts: [] },
  design: "Timeline",
};
function form() {
  const body = new FormData();
  body.set("plan", JSON.stringify(plan));
  return body;
}

test("invalid plans and unsupported media fail before launch", async () => {
  const body = form();
  body.set("source", new Blob(["bad"], { type: "text/html" }));
  await assert.rejects(queueExport("alice", body, ""), /supported video/);
  body.set(
    "plan",
    JSON.stringify({ ...plan, settings: { ...plan.settings, duration: 61 } }),
  );
  await assert.rejects(queueExport("alice", body, ""), /settings/);
});
test("private video lifecycle", async (t) => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "rearvy-exports-"));
  const prev = process.env.REARVY_MOTION_STORAGE;
  process.env.REARVY_MOTION_STORAGE = root;
  t.after(async () => {
    if (prev === undefined) delete process.env.REARVY_MOTION_STORAGE;
    else process.env.REARVY_MOTION_STORAGE = prev;
    await fs.rm(root, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 300,
    });
  });
  const id = randomUUID();
  const parent = path.join(
    root,
    createHash("sha256").update("alice").digest("hex"),
  );
  const dir = path.join(parent, id);
  await fs.mkdir(dir, { recursive: true });
  async function state(state: string, created = Date.now()) {
    await fs.writeFile(
      path.join(dir, "status.json"),
      JSON.stringify({ id, created, state, progress: 0, title: "Test" }),
    );
  }
  await state("rendering");
  assert.equal(await changeExport("bob", id, true), false);
  assert.equal(await changeExport("alice", "../" + id, true), false);
  assert.equal(await changeExport("alice", id, false), false);
  assert.equal(await downloadExport("alice", id), undefined);
  await assert.rejects(queueExport("alice", form(), ""), /current export/);
  await state("ready");
  await fs.writeFile(path.join(dir, "video.mp4"), "owner only");
  assert.equal(await downloadExport("bob", id), undefined);
  assert.deepEqual(await listExports("bob"), []);
  assert.equal(await changeExport("alice", id, true), false);
  assert.equal(await (await downloadExport("alice", id))?.text(), "owner only");
  await state("ready", Date.now() - 8 * 86400000);
  assert.deepEqual(await listExports("alice"), []);
  assert.equal(existsSync(dir), false);

  await t.test(
    "headless render and cancellation",
    { skip: process.env.REARVY_TEST_RENDER !== "1" },
    async () => {
      const browser = renderer();
      assert.ok(browser);
      async function terminal() {
        for (let i = 0; i < 240; i++) {
          const [job] = await listExports("alice");
          if (["ready", "cancelled", "failed"].includes(job.state)) return job;
          await wait(250);
        }
        assert.fail("Timed out waiting for renderer");
      }
      const job = await queueExport("alice", form(), browser);
      assert.equal(await changeExport("alice", job.id, true), true);
      assert.equal((await terminal()).state, "cancelled");
      assert.equal(await downloadExport("alice", job.id), undefined);
      const second = await queueExport("alice", form(), browser);
      const done = await terminal();
      assert.equal(done.state, "ready", done.error);
      const video = await downloadExport("alice", second.id);
      assert.ok(video);
      assert.equal(
        Buffer.from(await video.arrayBuffer()).toString("ascii", 4, 8),
        "ftyp",
      );
      for (const item of [job, second]) {
        const inputs = path.join(parent, item.id, "input");
        for (let i = 0; i < 30 && existsSync(inputs); i++) await wait(100);
        assert.equal(existsSync(inputs), false);
        assert.ok(await changeExport("alice", item.id, false));
      }
    },
  );
});
