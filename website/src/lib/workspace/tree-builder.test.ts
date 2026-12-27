import assert from "node:assert/strict";
import test from "node:test";

import {
  buildTreeFromVirtualItems,
  countFiles,
  filterTree,
} from "./tree-builder";

test("builds a deterministic directory-first workspace tree", () => {
  const tree = buildTreeFromVirtualItems([
    {
      id: "readme",
      title: "README.md",
      relativePath: "README.md",
      category: "Document",
      content: "# Project",
    },
    {
      id: "nested",
      title: "index.ts",
      relativePath: "src/index.ts",
      category: "Code",
      content: "export {};",
    },
    {
      id: "config",
      title: "package.json",
      relativePath: "package.json",
      category: "Code",
      content: "{}",
    },
  ]);

  assert.deepEqual(tree.children?.map((child) => child.name), [
    "src",
    "package.json",
    "README.md",
  ]);
  assert.equal(tree.children?.[0].children?.[0].name, "index.ts");
  assert.equal(countFiles(tree), 3);
});

test("filters nested files without losing their parent directories", () => {
  const tree = buildTreeFromVirtualItems([
    {
      id: "nested",
      title: "index.ts",
      relativePath: "src/index.ts",
      category: "Code",
      content: "export {};",
    },
    {
      id: "notes",
      title: "notes.md",
      relativePath: "docs/notes.md",
      category: "Document",
      content: "Notes",
    },
  ]);

  const filtered = filterTree(tree, "index");

  assert.deepEqual(filtered?.children?.map((child) => child.name), ["src"]);
  assert.equal(filtered?.children?.[0].children?.[0].name, "index.ts");
});
