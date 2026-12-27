import assert from "node:assert/strict";
import test from "node:test";
import { MAX_POINT_TARGETS, describePointingProtocol, parsePointTags } from "./point-tags";

const SIZE = { width: 1600, height: 900 };

test("pixels become display fractions and the tag is removed", () => {
  const parsed = parsePointTags("Click the gear icon [POINT:800,450:Settings gear] to open settings.", SIZE);
  assert.equal(parsed.text, "Click the gear icon to open settings.");
  assert.equal(parsed.targets.length, 1);
  assert.equal(parsed.targets[0].label, "Settings gear");
  assert.ok(Math.abs(parsed.targets[0].x - 0.5) < 0.01);
  assert.ok(Math.abs(parsed.targets[0].y - 0.5) < 0.01);
});

test("steps keep the order they were given", () => {
  const parsed = parsePointTags("First [POINT:100,100:File menu] then [POINT:300,200:Export].", SIZE);
  assert.deepEqual(parsed.targets.map((target) => target.label), ["File menu", "Export"]);
  assert.equal(parsed.text, "First then.");
});

test("positions outside the screenshot are dropped but the text is still cleaned", () => {
  const parsed = parsePointTags("Over there [POINT:1600,10:Off screen] and here [POINT:5,5:Corner].", SIZE);
  assert.deepEqual(parsed.targets.map((target) => target.label), ["Corner"]);
  assert.ok(!parsed.text.includes("POINT"));
});

test("the number of steps is capped", () => {
  const tags = Array.from({ length: 10 }, (_, index) => `[POINT:${index * 10},5:s${index}]`).join(" ");
  assert.equal(parsePointTags(`Steps ${tags}`, SIZE).targets.length, MAX_POINT_TARGETS);
});

test("none, truncated and malformed tags are removed without producing targets", () => {
  assert.deepEqual(parsePointTags("Nothing to show [POINT:none].", SIZE), { text: "Nothing to show.", targets: [] });
  assert.equal(parsePointTags("Cut off [POINT:12,", SIZE).text, "Cut off");
  assert.deepEqual(parsePointTags("Bad [POINT:abc,def:x] tag", SIZE).targets, []);
});

test("every tag is ignored when the image size is unknown", () => {
  const parsed = parsePointTags("Here [POINT:10,10:Thing].", null);
  assert.deepEqual(parsed.targets, []);
  assert.equal(parsed.text, "Here.");
});

test("labels are cleaned and bounded", () => {
  const [target] = parsePointTags(`Go [POINT:10,10:${"x".repeat(200)}]`, SIZE).targets;
  assert.ok(target.label.length <= 60);
  assert.equal(parsePointTags("Go [POINT:10,10:  spaced   out  ]", SIZE).targets[0].label, "spaced out");
});

test("a reply without tags is untouched", () => {
  assert.deepEqual(parsePointTags("Just an answer.\nWith two lines.", SIZE), {
    text: "Just an answer.\nWith two lines.",
    targets: [],
  });
});

test("the protocol text states the screenshot size and the tag format", () => {
  const text = describePointingProtocol(SIZE);
  assert.ok(text.includes("1600 by 900"));
  assert.ok(text.includes("[POINT:x,y:short label]"));
});

test("a :click suffix marks a step the user must click, and is not part of the label", () => {
  const parsed = parsePointTags("Open it [POINT:100,100:File menu:click] then pick [POINT:200,300:Export].", SIZE);
  assert.equal(parsed.targets[0].label, "File menu");
  assert.equal(parsed.targets[0].waitForClick, true);
  assert.equal(parsed.targets[1].waitForClick, undefined);
  assert.ok(!parsed.text.includes("click"));
  assert.equal(parsePointTags("Go [POINT:5,5::click]", SIZE).targets[0].label, "");
  assert.equal(parsePointTags("Go [POINT:5,5:Click here]", SIZE).targets[0].waitForClick, undefined, "a label that merely contains click is not a flag");
});

test("the protocol explains :click to the model", () => {
  assert.ok(describePointingProtocol(SIZE).includes(":click"));
});

test("shape tags attach to the current step and are returned as fractions", () => {
  const parsed = parsePointTags(
    "This is the timeline [POINT:800,450:Timeline] [BOX:100,200,400,100:Clips] [ARROW:500,250,900,250:Plays left to right] [NOTE:100,400:Drag clips here].",
    SIZE,
    { mode: "teach" },
  );
  assert.equal(parsed.targets.length, 1);
  const shapes = parsed.targets[0].shapes ?? [];
  assert.deepEqual(shapes.map((shape) => shape.kind), ["box", "arrow", "note"]);
  const [box] = shapes;
  assert.equal(box.kind, "box");
  if (box.kind === "box") {
    assert.ok(Math.abs(box.x - 100 / 1600) < 1e-9 && Math.abs(box.w - 400 / 1600) < 1e-9);
    assert.equal(box.label, "Clips");
  }
  assert.ok(!/BOX|ARROW|NOTE|POINT/.test(parsed.text));
  assert.equal(parsed.text, "This is the timeline .".replace(" .", "."));
});

test("a step with no [POINT] of its own gets the pointer at its first shape", () => {
  const parsed = parsePointTags("Here is the idea [BOX:200,200,200,100:Input] [ARROW:400,250,600,250] [BOX:600,200,200,100:Output]", SIZE, { mode: "teach" });
  assert.equal(parsed.targets.length, 1);
  assert.equal(parsed.targets[0].shapes?.length, 3);
  assert.ok(Math.abs(parsed.targets[0].x - 300 / 1600) < 1e-9, "anchored on the first box's centre");
});

test("shapes are bounded per step and overall, and invalid ones are dropped", () => {
  const many = Array.from({ length: 20 }, (_, index) => `[BOX:${10 + index},10,50,50:b${index}]`).join(" ");
  assert.equal(parsePointTags(`Go [POINT:5,5:Start] ${many}`, SIZE, { mode: "teach" }).targets[0].shapes?.length, 8);
  const steps = Array.from({ length: 6 }, (_, index) => `[POINT:${10 + index},10:s${index}] ${Array.from({ length: 8 }, (_, j) => `[BOX:${20 + j},20,30,30]`).join(" ")}`).join(" ");
  const total = parsePointTags(steps, SIZE, { mode: "teach" }).targets.reduce((sum, target) => sum + (target.shapes?.length ?? 0), 0);
  assert.equal(total, 24);
  const bad = parsePointTags("Go [POINT:5,5:Start] [BOX:0,0,1,1] [BOX:5000,5,40,40] [ARROW:5,5,6,6] [NOTE:5,5] [CIRCLE:5,5,1]", SIZE, { mode: "teach" });
  assert.equal(bad.targets[0].shapes, undefined);
  assert.ok(!bad.text.includes("["));
});

test("a lesson may have more steps than a quick answer", () => {
  const tags = Array.from({ length: 10 }, (_, index) => `[POINT:${10 + index * 10},5:s${index}]`).join(" ");
  assert.equal(parsePointTags(tags, SIZE).targets.length, 6);
  assert.equal(parsePointTags(tags, SIZE, { mode: "teach" }).targets.length, 8);
});

test("the teaching protocol explains the drawing tags and the plain protocol does not", () => {
  assert.ok(describePointingProtocol(SIZE, "teach").includes("[ARROW:x1,y1,x2,y2:label]"));
  assert.ok(!describePointingProtocol(SIZE).includes("[ARROW"));
});

test("an unclosed shape tag never leaks into the spoken text", () => {
  assert.equal(parsePointTags("Look [BOX:10,10,50", SIZE, { mode: "teach" }).text, "Look");
});

test("colours and the richer drawing tags are parsed", () => {
  const size = { width: 1000, height: 500 };
  const { text, targets } = parsePointTags(
    "Look at the kick row. [POINT:100,100:Kick row] [BOX:80,80,400,40:Kick row:red] [HIGHLIGHT:90,90,200,20:Steps:yellow] [UNDERLINE:90,130,300,130:Pattern] [POLY:100,400,200,300,300,400:Triangle:green] [CURVE:100,200,150,150,250,200:Flow:pink]",
    size,
    { mode: "teach" },
  );
  assert.equal(text, "Look at the kick row.");
  const shapes = targets[0].shapes!;
  assert.deepEqual(shapes.map((s) => s.kind), ["box", "highlight", "underline", "poly", "curve"]);
  assert.equal((shapes[0] as { color?: string }).color, "red");
  assert.equal((shapes[0] as { label: string }).label, "Kick row");
  assert.equal((shapes[2] as { color?: string }).color, undefined);
  assert.equal((shapes[3] as { points: unknown[] }).points.length, 3);
});

test("a label that is only a colour word stays a label, and bad polygons are dropped", () => {
  const size = { width: 1000, height: 500 };
  const note = parsePointTags("[NOTE:10,10:red]", size, { mode: "teach" }).targets[0].shapes![0] as { label: string; color?: string };
  assert.equal(note.label, "red");
  assert.equal(note.color, undefined);
  assert.equal(parsePointTags("[POLY:1,1,2,2:two points]", size, { mode: "teach" }).targets.length, 0);
  assert.equal(parsePointTags("[POLY:1,1,2,2,3,3,4:odd]", size, { mode: "teach" }).targets.length, 0);
  assert.equal(parsePointTags("[CURVE:5,5,5,5,5,5:zero length]", size, { mode: "teach" }).targets.length, 0);
});

test("an ink path traces points and ends in an arrow; bad paths are dropped", () => {
  const size = { width: 1000, height: 500 };
  const { text, targets } = parsePointTags("The ring is numbered clockwise. [PATH:100,100,200,80,300,150,260,260:numbering direction:green]", size, { mode: "teach" });
  assert.equal(text, "The ring is numbered clockwise.");
  const shape = targets[0].shapes![0] as { kind: string; points: unknown[]; color?: string; label: string };
  assert.equal(shape.kind, "path");
  assert.equal(shape.points.length, 4);
  assert.equal(shape.color, "green");
  assert.equal(shape.label, "numbering direction");
  assert.equal(parsePointTags("[PATH:100,100:one point]", size, { mode: "teach" }).targets.length, 0, "needs two points");
  assert.equal(parsePointTags("[PATH:100,100,101,101:tiny]", size, { mode: "teach" }).targets.length, 0, "start and end must differ");
  assert.equal(parsePointTags("[PATH:100,100,5000,80:outside]", size, { mode: "teach" }).targets.length, 0);
  assert.equal(parsePointTags(`[PATH:${Array.from({ length: 26 }, (_, i) => i * 10).join(",")}:too long]`, size, { mode: "teach" }).targets.length, 0);
});
