/** Opt-in synthetic provider test. Never captures a screen or sends OS input. */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { callComputerModel } from "../../website/src/lib/computer-use/models";
import { computerModelRequestSchema } from "../../website/src/lib/computer-use/policy";
const root = process.cwd();
const require = createRequire(import.meta.url);
const { ComputerUseProcess, runtimePaths } = require("../../desktop-app/lib/computer-use-process.cjs");
for (const line of fs.readFileSync(path.join(root, "website/.env.local"), "utf8").split(/\r?\n/)) {
  const match = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
}
async function main() {
  const paths = runtimePaths();
  const fixture = spawnSync(paths.python, ["-c", "from PIL import Image,ImageDraw;import io,base64;im=Image.new('RGB',(1920,1080),'white');ImageDraw.Draw(im).rectangle((860,440,1060,640),fill='red');b=io.BytesIO();im.save(b,format='PNG');print(base64.b64encode(b.getvalue()).decode())"], { encoding: "utf8", windowsHide: true });
  if (fixture.status !== 0) throw new Error("Synthetic image generation failed");
  const token = randomBytes(32).toString("hex");
  const failures: string[] = [];
  const server = http.createServer(async (request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
    try {
      let raw = "";
      for await (const chunk of request) { raw += chunk.toString(); if (raw.length > 4_000_000) throw new Error("Body too large"); }
      const body = computerModelRequestSchema.parse(JSON.parse(raw));
      const result = await callComputerModel(body.model.endsWith("grounding") ? "grounding" : "reasoning", body);
      if (body.model.endsWith("grounding")) console.log("Synthetic grounding response:", result.choices[0].message.content.slice(0, 400));
      response.setHeader("content-type", "application/json"); response.end(JSON.stringify(result));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Model compatibility error";
      failures.push(message); response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: { message } }));
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test proxy failed");
  const host = new ComputerUseProcess(paths);
  try {
    host.launch();
    await host.request("init", { ...paths, width: 1920, height: 1080, token, lease: token, baseUrl: `http://127.0.0.1:${address.port}/v1` });
    await host.request("preflight", {});
    console.log("Actual NVIDIA vision and OpenRouter grounding: synthetic preflight passed.");
    const result = await host.request("predict", { task: "Click the center of the red square once.", image: fixture.stdout.trim() });
    if (result.method !== "click" || result.actions.length !== 1 || Math.abs(result.actions[0].x - 960) > 100 || Math.abs(result.actions[0].y - 540) > 100) throw new Error("Synthetic prediction did not identify the square");
    console.log("Actual AgentS3 prediction -> OSWorldACI grounding -> typed click: passed. No input executed.");
  } catch (error) {
    console.error([...new Set(failures)].join("\n")); throw error;
  } finally { host.close(); server.closeAllConnections(); server.close(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
