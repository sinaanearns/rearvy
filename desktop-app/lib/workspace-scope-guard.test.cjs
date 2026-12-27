"use strict";

const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const fs = require("node:fs/promises");
const { test } = require("node:test");

const { assertPathInsideScope, isPathInsideScope } = require("./workspace-scope.cjs");

test("path containment accepts the scope itself and its descendants", () => {
  const scope = path.resolve("/approved/workspace");
  assert.equal(isPathInsideScope(scope, scope), true);
  assert.equal(isPathInsideScope(path.join(scope, "notes", "a.txt"), scope), true);
  assert.equal(isPathInsideScope(path.resolve("/approved/workspace-sibling"), scope), false);
  assert.equal(isPathInsideScope(path.resolve("/elsewhere/secret"), scope), false);
  assert.equal(isPathInsideScope(path.join(scope, "..", "secret"), scope), false);
  assert.equal(isPathInsideScope(scope, ""), false);
});

test("assertPathInsideScope fails closed without an approved folder", () => {
  assert.throws(() => assertPathInsideScope("/anything", null), /No desktop folder scope is selected/);
  assert.throws(
    () => assertPathInsideScope("/anything", { mode: "folder", path: "" }),
    /No desktop folder scope is selected/,
  );
  assert.throws(() => assertPathInsideScope("", { mode: "full-access" }), /Path is required/);
  // An explicit full-access grant is the one way out.
  assert.doesNotThrow(() => assertPathInsideScope("/anything", { mode: "full-access", path: "" }));
});

test("workflow file actions cannot escape the approved folder", async () => {
  const { WorkflowExecutor } = require("./workflow-executor.cjs");

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-scope-"));
  const approved = path.join(root, "approved");
  const outside = path.join(root, "outside");
  await fs.mkdir(approved, { recursive: true });
  await fs.mkdir(outside, { recursive: true });
  const insideFile = path.join(approved, "ok.txt");
  const outsideFile = path.join(outside, "secret.txt");
  await fs.writeFile(insideFile, "inside", "utf8");
  await fs.writeFile(outsideFile, "top secret", "utf8");

  try {
    const executor = new WorkflowExecutor({
      mainWindow: null,
      userId: "test-user",
      resolveWorkspaceScope: () => ({ mode: "folder", path: approved }),
    });

    assert.equal(await executor.readFile({ filePath: insideFile }), "inside");

    await assert.rejects(
      () => executor.readFile({ filePath: outsideFile }),
      /outside the selected desktop scope/,
      "reading outside the approved folder must be refused",
    );
    await assert.rejects(
      () => executor.readFile({ filePath: path.join(approved, "..", "outside", "secret.txt") }),
      /outside the selected desktop scope/,
      "traversal out of the approved folder must be refused",
    );
    await assert.rejects(
      () => executor.writeFile({ filePath: outsideFile, content: "owned" }),
      /outside the selected desktop scope/,
    );
    await assert.rejects(
      () => executor.trashPath({ path: outsideFile }),
      /outside the selected desktop scope/,
    );
    await assert.rejects(
      () => executor.listDirectory({ path: outside }),
      /outside the selected desktop scope/,
    );
    await assert.rejects(
      () => executor.copyPath({ sourcePath: insideFile, destinationPath: path.join(outside, "copy.txt") }),
      /outside the selected desktop scope/,
      "a copy must not write outside the approved folder",
    );

    assert.equal(await fs.readFile(outsideFile, "utf8"), "top secret");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("a workflow executor with no approved folder cannot touch files at all", async () => {
  const { WorkflowExecutor } = require("./workflow-executor.cjs");
  const executor = new WorkflowExecutor({ mainWindow: null, userId: "test-user" });

  await assert.rejects(
    () => executor.readFile({ filePath: path.join(os.homedir(), ".ssh", "id_rsa") }),
    /No desktop folder scope is selected/,
  );
});

test("a symlink or junction inside the approved folder cannot reach outside it", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-scope-link-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const approved = path.join(root, "approved");
  const outside = path.join(root, "outside");
  await fs.mkdir(path.join(approved, "real-subfolder"), { recursive: true });
  await fs.mkdir(outside);
  await fs.writeFile(path.join(outside, "secret.txt"), "private");

  // A junction needs no admin rights on Windows; elsewhere a cloned repository
  // can ship a relative directory symlink.
  const escapeLink = path.join(approved, "escape");
  await fs.symlink(outside, escapeLink, process.platform === "win32" ? "junction" : "dir");

  assert.equal(isPathInsideScope(path.join(escapeLink, "secret.txt"), approved), false);
  assert.equal(isPathInsideScope(escapeLink, approved), false);
  // A file about to be created behind the link is refused too.
  assert.equal(isPathInsideScope(path.join(escapeLink, "new", "file.txt"), approved), false);
  assert.throws(
    () => assertPathInsideScope(path.join(escapeLink, "secret.txt"), { mode: "folder", path: approved }),
    /outside the selected desktop scope/,
  );

  // Ordinary files and not-yet-created paths inside the folder still pass.
  assert.equal(isPathInsideScope(path.join(approved, "real-subfolder", "a.txt"), approved), true);
  assert.equal(isPathInsideScope(path.join(approved, "new-folder", "b.txt"), approved), true);

  // A link that stays inside the folder is fine.
  const innerLink = path.join(approved, "inner");
  await fs.symlink(
    path.join(approved, "real-subfolder"),
    innerLink,
    process.platform === "win32" ? "junction" : "dir",
  );
  assert.equal(isPathInsideScope(path.join(innerLink, "a.txt"), approved), true);
});

test("a dangling link inside the approved folder is refused", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-scope-dangling-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const approved = path.join(root, "approved");
  await fs.mkdir(approved);
  // A write through this link would create files outside the folder once the
  // target directory appears.
  const dangling = path.join(approved, "dangling");
  await fs.symlink(
    path.join(root, "outside-not-created-yet"),
    dangling,
    process.platform === "win32" ? "junction" : "dir",
  );

  assert.equal(isPathInsideScope(dangling, approved), false);
  assert.equal(isPathInsideScope(path.join(dangling, "created-by-write.txt"), approved), false);
});
