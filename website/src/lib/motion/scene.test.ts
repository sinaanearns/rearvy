import test from "node:test";
import assert from "node:assert/strict";
import { sceneSchema, interpolate } from "./scene";
import { motionRequest, brief } from "./brief";
const layer = {
  kind: "text",
  text: "Hi",
  box: [500, 500, 500, 80],
  keys: [
    [0, 0, 0, 0.8, 0, 0],
    [1, 30, 20, 1, 1, 0],
  ],
};
const scene = {
  narration: "Hey there",
  description: "Greeting",
  background: ["#123456"],
  layers: [layer],
};
test("accepts motion with stationary backgrounds and interpolates", () => {
  const parsed = sceneSchema.parse({
    ...scene,
    layers: [{ kind: "rect", box: [500, 500, 1000, 1000] }, layer],
  });
  assert.equal(parsed.layers[0].keys.length, 1);
  assert.deepEqual(
    interpolate(parsed.layers[1].keys, 0.5),
    [0.5, 15, 10, 0.9, 0.5, 0],
  );
});
test("rejects unsupported content, unsafe graphics, giant outputs and invalid motion", () => {
  for (const bad of [
    { kind: "script" },
    { kind: "path", path: "<script/>" },
    { fill: "url(http://example.org)" },
    {
      keys: [
        [1, 0, 0, 1, 1, 0],
        [0, 0, 0, 1, 1, 0],
      ],
    },
    { keys: [[0, 0, 0, 1, 1, 0]] },
    { box: [500, 500, -100, 50] },
    { kind: "crop" },
  ]) {
    assert.equal(
      sceneSchema.safeParse({ ...scene, layers: [{ ...layer, ...bad }] })
        .success,
      false,
    );
  }
  assert.equal(
    sceneSchema.safeParse({ ...scene, layers: Array(65).fill(layer) }).success,
    false,
  );
});
test("reference image prompts select graphics", () => {
  for (const s of [
    "Animate this image",
    "Please animate my artwork",
    "Turn this picture into a video",
  ]) {
    assert.equal(motionRequest(s), true);
    assert.equal(brief(s).edit, false);
  }
});
