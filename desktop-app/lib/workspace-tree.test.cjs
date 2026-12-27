const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  buildDirectoryTree,
  normalizeTreeMaxDepth,
  normalizeTreeMaxEntries,
} = require("./workspace-tree.cjs");

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-workspace-tree-"));
  await fs.mkdir(path.join(root, ".git"));
  await fs.mkdir(path.join(root, ".github", "workflows"), { recursive: true });
  await fs.mkdir(path.join(root, "src"));
  await fs.mkdir(path.join(root, "node_modules", "hidden-package"), { recursive: true });
  await fs.writeFile(path.join(root, ".gitignore"), "node_modules\n", "utf8");
  await fs.writeFile(path.join(root, "README.md"), "# Fixture\n", "utf8");
  await fs.writeFile(path.join(root, ".github", "workflows", "ci.yml"), "name: CI\n", "utf8");
  await fs.writeFile(path.join(root, "src", "index.ts"), "export {};\n", "utf8");
  await fs.writeFile(path.join(root, "node_modules", "hidden-package", "index.js"), "", "utf8");
  return root;
}

test("lists selected-folder files while omitting only the .git metadata directory", async (t) => {
  const root = await createFixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const tree = await buildDirectoryTree(root);
  const names = tree.children.map((child) => child.name);

  assert.deepEqual(names, [".github", "node_modules", "src", ".gitignore", "README.md"]);
  assert.equal(names.includes(".git"), false);

  const github = tree.children.find((child) => child.name === ".github");
  assert.equal(github.children[0].name, "workflows");
  assert.equal(github.children[0].children[0].name, "ci.yml");

  const dependencies = tree.children.find((child) => child.name === "node_modules");
  assert.equal(dependencies.isIgnored, true);
  assert.deepEqual(dependencies.children, []);
});

test("respects bounded traversal options", async (t) => {
  const root = await createFixture();
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const tree = await buildDirectoryTree(root, { maxDepth: 1, maxEntries: 3 });

  assert.equal(tree.children.length, 3);
  assert.equal(tree.isTruncated, true);
  assert.equal(tree.children[0].name, ".github");
  assert.deepEqual(tree.children[0].children, []);
});

test("normalizes renderer-provided traversal limits", () => {
  assert.equal(normalizeTreeMaxDepth(Number.POSITIVE_INFINITY), 6);
  assert.equal(normalizeTreeMaxDepth(-5), 0);
  assert.equal(normalizeTreeMaxDepth(100), 12);
  assert.equal(normalizeTreeMaxEntries(Number.NaN), 10_000);
  assert.equal(normalizeTreeMaxEntries(100_000), 50_000);
});
