import assert from "node:assert/strict";
import test from "node:test";
import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { fileURLToPath } from "node:url";

// Exercise real alarm dispatch and SQLite persistence with local inference.
test(
  "a Durable Object finishes after the submit response closes",
  { timeout: 30000 },
  async (t) => {
    const { outputFiles } = await build({
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      stdin: {
        resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        contents: `
      import {AccountWork} from "./work.ts";
      export class TestWork extends AccountWork {
        constructor(ctx){super(ctx,{AI:{run:async (_model,{messages})=>({
          response:messages.length===1?"private draft":"complete reply"
        })}})}
      }
      export default {fetch(request,env){
        return env.WORK.get(env.WORK.idFromName("test-account")).fetch(request);
      }};
    `,
      },
    });
    const mf = new Miniflare({
      modules: true,
      script: outputFiles[0].text,
      durableObjects: { WORK: { className: "TestWork", useSQLite: true } },
      compatibilityDate: "2025-09-01",
    });
    t.after(() => mf.dispose());
    const base = "https://example.com/internal/answers";
    const question = "Take your time and compare the vendors.";
    const queued = await mf.dispatchFetch(base, {
      method: "POST",
      body: JSON.stringify({
        question,
        messages: [{ role: "user", content: question }],
      }),
    });
    assert.equal(queued.status, 200);
    const { id } = await queued.json();
    const result = await mf.dispatchFetch(base + "?wait=1&id=" + id);
    assert.equal(result.status, 200);
    const reply = await result.json();
    assert.equal(reply.answer, "complete reply");
    assert.equal(reply.draft, undefined);
    assert.deepEqual(reply.messages, []);
  },
);
