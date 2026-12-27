import assert from "node:assert/strict";
import test from "node:test";
import { CANVAS, diagramSearchQuery, isDiagramRequest, layoutDiagram, parseDiagramSpec, requestDiagram, type DiagramSpec } from "./diagram";
import { generateDiagramSpec } from "./diagram-generate";

test("asking for a diagram of a topic is a diagram request; asking about one on screen is not", () => {
  for (const yes of [
    "explain clueso to me with a diagram",
    "can you draw a diagram of how oauth works",
    "make a flowchart of the signup process",
    "sketch how a heart pumps blood",
    "give me a mind map for my startup",
    "explain it with a diagram",
    "visualize how DNS works",
    "explain how a chat application works with a diagram",
    "draw the diagram of the login flow",
    "make a diagram for my onboarding",
  ]) assert.equal(isDiagramRequest(yes), true, yes);
  for (const no of [
    "explain this diagram",
    "what does this chart mean",
    "teach me this",
    "explain this to me",
    "open my files",
    "what is the weather",
    "draw this",
    "explain the chat application activity diagram",
    "can you explain the diagram on my screen",
    "what does my flowchart mean",
    "walk me through the diagram I opened",
  ]) assert.equal(isDiagramRequest(no), false, no);
});

test("the search query keeps the subject and drops the filler", () => {
  assert.equal(diagramSearchQuery("explain clueso to me with a diagram"), "clueso what is it");
  assert.equal(diagramSearchQuery("explain it with a diagram"), "");
});

const spec: DiagramSpec = {
  title: "How it works",
  spoken: "First you record, then it edits.",
  nodes: [
    { id: "a", label: "Record", detail: "screen + voice" },
    { id: "b", label: "Edit" },
    { id: "c", label: "Share" },
    { id: "d", label: "Analytics" },
  ],
  edges: [
    { from: "a", to: "b", label: "uploads" },
    { from: "b", to: "c" },
    { from: "b", to: "d" },
  ],
};

test("the model's JSON is parsed leniently and bad parts are dropped", () => {
  const raw = "Sure!\n```json\n" + JSON.stringify({ ...spec, nodes: [...spec.nodes, { id: "a", label: "dup" }], edges: [...spec.edges, { from: "a", to: "zzz" }, { from: "a", to: "a" }] }) + "\n```";
  const parsed = parseDiagramSpec(raw)!;
  assert.equal(parsed.nodes.length, 4, "duplicate id removed");
  assert.equal(parsed.edges.length, 3, "dangling and self edges removed");
  assert.equal(parseDiagramSpec("no json here"), null);
  assert.equal(parseDiagramSpec(JSON.stringify({ ...spec, nodes: [spec.nodes[0]] })), null, "needs two nodes");
  assert.equal(parseDiagramSpec("{ broken"), null);
});

test("layout keeps boxes apart and inside the canvas, and arrows run box edge to box edge", () => {
  const { targets } = layoutDiagram(spec);
  const nodes = targets.flatMap((t) => t.shapes ?? []).filter((s) => s.kind === "node") as Array<{ x: number; y: number; w: number; h: number }>;
  assert.equal(nodes.length, 4);
  for (const n of nodes) {
    assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= 1 && n.y + n.h <= 1, "inside the canvas");
  }
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i];
      const b = nodes[j];
      const apart = a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
      assert.ok(apart, `nodes ${i} and ${j} overlap`);
    }
  }
  const arrows = targets.flatMap((t) => t.shapes ?? []).filter((s) => s.kind === "arrow" || s.kind === "path");
  assert.equal(arrows.length, 3);
  assert.ok(CANVAS.width / CANVAS.height > 1.7);
});

test("the diagram builds up: each step adds its nodes and the arrows that reach them", () => {
  const { targets } = layoutDiagram(spec);
  assert.equal(targets.length, 3, "three columns, three steps");
  assert.equal(targets[0].shapes?.filter((s) => s.kind === "node").length, 1);
  assert.equal(targets[0].shapes?.some((s) => s.kind === "note"), true, "the title comes first");
  assert.equal(targets[1].shapes?.filter((s) => s.kind === "arrow" || s.kind === "path").length, 1, "a to b arrives with b");
  assert.equal(targets[2].shapes?.filter((s) => s.kind === "node").length, 2);
  assert.equal(targets[2].shapes?.filter((s) => s.kind === "arrow" || s.kind === "path").length, 2);
});

test("cycles and unconnected nodes still lay out, within the limits", () => {
  const cyc: DiagramSpec = { title: "Loop", spoken: "Round.", nodes: ["a", "b", "c"].map((id) => ({ id, label: id })), edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }] };
  const { targets } = layoutDiagram(cyc);
  assert.ok(targets.length >= 1 && targets.length <= 6);
  const lone: DiagramSpec = { title: "Ideas", spoken: "Ideas.", nodes: Array.from({ length: 10 }, (_, i) => ({ id: `n${i}`, label: `Idea ${i}` })), edges: [] };
  const laid = layoutDiagram(lone);
  assert.ok(laid.targets.every((t) => (t.shapes?.length ?? 0) <= 12));
  assert.ok(laid.targets.reduce((sum, t) => sum + (t.shapes?.length ?? 0), 0) <= 40);
});

test("the server asks for the spec, retries once, and uses search results as sources", async () => {
  const prompts: string[] = [];
  let calls = 0;
  const result = await generateDiagramSpec({
    generate: async (options) => {
      calls += 1;
      prompts.push(JSON.stringify(options.messages));
      return { text: calls === 1 ? "sorry, no" : JSON.stringify(spec) };
    },
    search: async () => [{ title: "Clueso", snippet: "AI video editor" }],
    request: "explain clueso with a diagram",
    userId: "u",
  });
  assert.equal(calls, 2);
  assert.ok(result && result.nodes.length === 4);
  assert.match(prompts[0], /AI video editor/);
  const none = await generateDiagramSpec({ generate: async () => ({ text: "nope" }), search: async () => { throw new Error("down"); }, request: "draw a diagram of x", userId: "u" });
  assert.equal(none, null);
});

test("the browser helper returns the spec or null, never throws", async () => {
  const ok = await requestDiagram({ request: "diagram of x", token: "t", fetcher: (async () => new Response(JSON.stringify({ spec }))) as typeof fetch });
  assert.equal(ok?.nodes.length, 4);
  const bad = await requestDiagram({ request: "diagram of x", token: "t", fetcher: (async () => new Response("{}", { status: 502 })) as typeof fetch });
  assert.equal(bad, null);
  const boom = await requestDiagram({ request: "diagram of x", token: "t", fetcher: (async () => { throw new Error("offline"); }) as typeof fetch });
  assert.equal(boom, null);
});

test("sloppy model output is repaired, not rejected", () => {
  const raw = JSON.stringify({
    title: "T".repeat(90),
    nodes: [
      { id: "a", label: "A very long label that goes well past the forty character limit", detail: null, step: "2" },
      { id: "b", label: "B", step: 9 },
      { id: "", label: "no id" },
    ],
    edges: [{ from: "a", to: "b", label: null }, { from: "a" }],
  });
  const parsed = parseDiagramSpec(raw)!;
  assert.ok(parsed, "still usable");
  assert.equal(parsed.nodes.length, 2);
  assert.equal(parsed.nodes[0].label.length, 40);
  assert.equal(parsed.edges.length, 1);
});

test("a reply cut off after some boxes still gives a diagram", () => {
  const cut = '{"title":"Heart","nodes":[{"id":"a","label":"Right atrium"},{"id":"b","label":"Right ventricle"}],"edges":[{"from":"a","to":"b","label":"flows"},{"from":"b","to":"c","la';
  const parsed = parseDiagramSpec(cut.slice(0, cut.lastIndexOf('{"from":"b"')).replace(/,$/, ""));
  assert.ok(parsed && parsed.nodes.length === 2 && parsed.edges.length === 1);
});

test("a figure places parts on the grid, keeps their colours and shapes, and arrows join facing edges", () => {
  const heart = parseDiagramSpec(JSON.stringify({
    title: "The heart",
    style: "figure",
    nodes: [
      { id: "ra", label: "Right atrium", shape: "ellipse", tone: "blue", at: { col: 2, row: 1, cols: 2 } },
      { id: "rv", label: "Right ventricle", shape: "ellipse", tone: "blue", at: { col: 2, row: 3, cols: 2 } },
      { id: "la", label: "Left atrium", shape: "ellipse", tone: "red", at: { col: 5, row: 1, cols: 2 } },
      { id: "lv", label: "Left ventricle", shape: "ellipse", tone: "red", at: { col: 5, row: 3, cols: 2 } },
    ],
    edges: [{ from: "ra", to: "rv", label: "tricuspid valve" }, { from: "la", to: "lv" }],
    spoken: "Blood enters the right atrium.",
  }))!;
  const { targets } = layoutDiagram(heart);
  const shapes = targets.flatMap((t) => t.shapes ?? []);
  const nodes = shapes.filter((s) => s.kind === "node") as Array<{ x: number; w: number; y: number; h: number; shape?: string; tone?: string; label: string }>;
  assert.equal(nodes.length, 4);
  assert.ok(nodes.every((n) => n.shape === "ellipse" && n.tone));
  const ra = nodes.find((n) => n.label === "Right atrium")!;
  const la = nodes.find((n) => n.label === "Left atrium")!;
  assert.ok(ra.x + ra.w <= la.x, "right atrium sits left of the left atrium, as the viewer sees it");
  const arrows = shapes.filter((s) => s.kind === "arrow") as Array<{ y1: number; y2: number }>;
  assert.ok(arrows[0].y2 > arrows[0].y1, "atrium to ventricle runs downward");
});

test("a figure whose parts collide or lack places falls back to the flow layout", () => {
  const spec = parseDiagramSpec(JSON.stringify({
    title: "X", style: "figure", spoken: "x",
    nodes: [{ id: "a", label: "A", at: { col: 1, row: 1 } }, { id: "b", label: "B", at: { col: 1, row: 1 } }],
    edges: [{ from: "a", to: "b" }],
  }))!;
  const { targets } = layoutDiagram(spec);
  const nodes = targets.flatMap((t) => t.shapes ?? []).filter((s) => s.kind === "node");
  assert.equal(nodes.length, 2, "both parts are still drawn");
});

test("a drawn subject: library silhouettes and safe custom paths are placed behind the parts", () => {
  const spec = parseDiagramSpec(JSON.stringify({
    title: "Heart", style: "figure", spoken: "x",
    art: [
      { name: "heart", at: { col: 2, row: 1, cols: 5, rows: 4 }, tone: "red" },
      { d: "M10 10 L90 10 L50 90 Z", at: { col: 7, row: 1 } },
      { d: "M0 0 L1 1 <script>", at: { col: 8, row: 4 } },
    ],
    nodes: [{ id: "a", label: "A", at: { col: 3, row: 2 } }, { id: "b", label: "B", at: { col: 5, row: 2 } }],
  }))!;
  const shapes = layoutDiagram(spec).targets.flatMap((t) => t.shapes ?? []);
  const art = shapes.filter((s) => s.kind === "art") as Array<{ d: string; w: number }>;
  assert.equal(art.length, 2, "the unsafe path is dropped");
  assert.match(art[0].d, /^M50 92/);
  assert.ok(shapes.findIndex((s) => s.kind === "art") < shapes.findIndex((s) => s.kind === "node"), "art is drawn first, so it sits behind");
});

test("asking about a diagram that is already on screen is taught over the screen, not redrawn", async () => {
  const { isOnScreenDiagramQuestion } = await import("./diagram");
  for (const yes of [
    "explain the chat application activity diagram",
    "can you explain the diagram on my screen",
    "what does my flowchart mean",
    "walk me through the diagram I opened",
    "describe this chart",
  ]) assert.equal(isOnScreenDiagramQuestion(yes), true, yes);
  for (const no of [
    "explain how oauth works with a diagram",
    "draw a diagram of the login flow",
    "what is a flowchart",
    "open the diagram app",
    "hello",
  ]) assert.equal(isOnScreenDiagramQuestion(no), false, no);
});

test("a connector between columns at different heights is a smooth elbow, not a diagonal", () => {
  const { targets } = layoutDiagram(spec);
  const paths = targets.flatMap((t) => t.shapes ?? []).filter((s) => s.kind === "path") as Array<{ points: Array<[number, number]> }>;
  assert.equal(paths.length, 2, "b to c and b to d leave b at different heights");
  for (const path of paths) {
    assert.equal(path.points.length, 9);
    const xs = path.points.map((point) => point[0]);
    assert.deepEqual([...xs].sort((a, b) => a - b), xs, "always moves forward, so it can never loop back on itself");
    const first = path.points[0][1];
    const second = path.points[1][1];
    const last = path.points[8][1];
    const beforeLast = path.points[7][1];
    assert.ok(Math.abs(second - first) < Math.abs(last - first) / 4, "leaves level");
    assert.ok(Math.abs(last - beforeLast) < Math.abs(last - first) / 4, "arrives level");
  }
});

test("parts get different shapes by meaning, and a diagram has no backdrop unless asked", async () => {
  const { guessNodeShape } = await import("./diagram");
  assert.equal(guessNodeShape("Start"), "pill");
  assert.equal(guessNodeShape("User"), "pill");
  assert.equal(guessNodeShape("Is the password valid?"), "diamond");
  assert.equal(guessNodeShape("User database"), "cylinder");
  assert.equal(guessNodeShape("Auth Server"), "cloud");
  assert.equal(guessNodeShape("Invoice PDF"), "document");
  assert.equal(guessNodeShape("Authenticate"), "box");
  assert.equal(guessNodeShape("Collect details"), "box");

  const flow = parseDiagramSpec(JSON.stringify({
    title: "Login", spoken: "x",
    nodes: [{ id: "a", label: "Start" }, { id: "b", label: "Is it valid?" }, { id: "c", label: "User database" }, { id: "d", label: "Show dashboard" }],
    edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "d" }],
  }))!;
  assert.equal(flow.backdrop, undefined, "no backdrop by default");
  const nodes = layoutDiagram(flow).targets.flatMap((t) => t.shapes ?? []).filter((s) => s.kind === "node") as Array<{ shape?: string; tone?: string }>;
  assert.deepEqual(nodes.map((n) => n.shape), ["pill", "diamond", "cylinder", "box"]);
  assert.equal(new Set(nodes.map((n) => n.tone)).size, 4, "different shapes also get different colours");
  assert.equal(parseDiagramSpec(JSON.stringify({ ...flow, backdrop: true }))?.backdrop, true);
  const explicit = parseDiagramSpec(JSON.stringify({ title: "x", spoken: "y", nodes: [{ id: "a", label: "A", shape: "hexagon" }, { id: "b", label: "B", shape: "star" }] }))!;
  assert.equal(explicit.nodes[0].shape, "hexagon");
  assert.equal(explicit.nodes[1].shape, undefined, "an unknown shape is dropped");
});
