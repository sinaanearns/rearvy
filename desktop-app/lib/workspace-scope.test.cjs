const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  DEFAULT_WORKSPACE_SCOPE,
  loadWorkspaceScope,
  normalizeWorkspaceScope,
  saveWorkspaceScope,
} = require("./workspace-scope.cjs");

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-workspace-scope-"));
  const approvedFolder = path.join(root, "approved-project");
  const scopeFilePath = path.join(root, "user-data", "workspace-scope.json");
  await fs.mkdir(approvedFolder);
  return { approvedFolder, root, scopeFilePath };
}

test("persists and restores an explicitly approved folder", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  await saveWorkspaceScope(fixture.scopeFilePath, {
    mode: "folder",
    path: fixture.approvedFolder,
  });

  assert.deepEqual(await loadWorkspaceScope(fixture.scopeFilePath), {
    mode: "folder",
    path: path.resolve(fixture.approvedFolder),
  });
});

test("does not restore missing folders or malformed scope files", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  await assert.rejects(
    saveWorkspaceScope(fixture.scopeFilePath, {
      mode: "folder",
      path: path.join(fixture.root, "missing-project"),
    }),
    /real directory/,
  );
  assert.deepEqual(await loadWorkspaceScope(fixture.scopeFilePath), DEFAULT_WORKSPACE_SCOPE);

  await fs.writeFile(fixture.scopeFilePath, "not-json", "utf8");
  assert.deepEqual(await loadWorkspaceScope(fixture.scopeFilePath), DEFAULT_WORKSPACE_SCOPE);
});

test("keeps full-access grants session-only", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  await saveWorkspaceScope(fixture.scopeFilePath, {
    mode: "folder",
    path: fixture.approvedFolder,
  });
  await saveWorkspaceScope(fixture.scopeFilePath, {
    mode: "full-access",
    path: fixture.approvedFolder,
  });

  await assert.rejects(fs.access(fixture.scopeFilePath));
  assert.deepEqual(await loadWorkspaceScope(fixture.scopeFilePath), DEFAULT_WORKSPACE_SCOPE);
  assert.deepEqual(normalizeWorkspaceScope({ mode: "unexpected", path: "" }), {
    mode: "folder",
    path: "",
  });
});
