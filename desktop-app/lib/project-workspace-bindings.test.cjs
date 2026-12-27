const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const {
  findProjectWorkspaceBinding,
  loadProjectWorkspaceBindings,
  saveProjectWorkspaceBinding,
} = require("./project-workspace-bindings.cjs");

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rearvy-project-bindings-"));
  const aiMainPath = path.join(root, "ai main");
  const rearvyPath = path.join(root, "rearvy2.0");
  const bindingsFilePath = path.join(root, "user-data", "project-workspace-bindings.json");
  await Promise.all([fs.mkdir(aiMainPath), fs.mkdir(rearvyPath)]);
  return { aiMainPath, bindingsFilePath, rearvyPath, root };
}

test("stores and restores a different local folder for each Project", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  await saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
    userId: "user-1",
    projectId: "project-ai-main",
    path: fixture.aiMainPath,
  });
  await saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
    userId: "user-1",
    projectId: "project-rearvy",
    path: fixture.rearvyPath,
  });

  const bindings = await loadProjectWorkspaceBindings(fixture.bindingsFilePath);
  assert.equal(
    findProjectWorkspaceBinding(bindings, "user-1", "project-ai-main")?.path,
    path.resolve(fixture.aiMainPath),
  );
  assert.equal(
    findProjectWorkspaceBinding(bindings, "user-1", "project-rearvy")?.path,
    path.resolve(fixture.rearvyPath),
  );
});

test("isolates the same Project ID between signed-in users", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  await saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
    userId: "user-1",
    projectId: "shared-project-id",
    path: fixture.aiMainPath,
  });
  await saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
    userId: "user-2",
    projectId: "shared-project-id",
    path: fixture.rearvyPath,
  });

  const bindings = await loadProjectWorkspaceBindings(fixture.bindingsFilePath);
  assert.equal(
    findProjectWorkspaceBinding(bindings, "user-1", "shared-project-id")?.path,
    path.resolve(fixture.aiMainPath),
  );
  assert.equal(
    findProjectWorkspaceBinding(bindings, "user-2", "shared-project-id")?.path,
    path.resolve(fixture.rearvyPath),
  );
});

test("rejects paths that are relative, missing, or not directories", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));
  const filePath = path.join(fixture.root, "not-a-directory.txt");
  await fs.writeFile(filePath, "file", "utf8");

  await assert.rejects(
    saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
      userId: "user-1",
      projectId: "project-1",
      path: "relative-folder",
    }),
    /must be absolute/,
  );
  await assert.rejects(
    saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
      userId: "user-1",
      projectId: "project-1",
      path: path.join(fixture.root, "missing"),
    }),
    /real directory/,
  );
  await assert.rejects(
    saveProjectWorkspaceBinding(fixture.bindingsFilePath, {
      userId: "user-1",
      projectId: "project-1",
      path: filePath,
    }),
    /real directory/,
  );
});

test("drops malformed bindings and folders that no longer exist", async (t) => {
  const fixture = await createFixture();
  t.after(() => fs.rm(fixture.root, { recursive: true, force: true }));

  await fs.mkdir(path.dirname(fixture.bindingsFilePath), { recursive: true });
  await fs.writeFile(
    fixture.bindingsFilePath,
    JSON.stringify({
      version: 1,
      bindings: [
        { userId: "", projectId: "bad", path: fixture.aiMainPath },
        {
          userId: "user-1",
          projectId: "missing-folder",
          path: path.join(fixture.root, "missing"),
        },
        {
          userId: "user-1",
          projectId: "ai-main",
          path: fixture.aiMainPath,
          updatedAt: new Date().toISOString(),
        },
      ],
    }),
    "utf8",
  );

  const bindings = await loadProjectWorkspaceBindings(fixture.bindingsFilePath);
  assert.equal(bindings.length, 1);
  assert.equal(bindings[0].projectId, "ai-main");
});
