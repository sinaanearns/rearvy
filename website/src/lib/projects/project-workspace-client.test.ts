import assert from "node:assert/strict";
import test from "node:test";
import {
  bindProjectWorkspaceFolder,
  resolveProjectWorkspaceScope,
  type DesktopProjectWorkspaceBridge,
} from "./project-workspace-client";

test("a Project route activates its own local folder instead of the global scope", async () => {
  let globalScopeReads = 0;
  const workspace: DesktopProjectWorkspaceBridge = {
    getScope: async () => {
      globalScopeReads += 1;
      return { mode: "folder", path: "C:\\Users\\sinaa\\rearvy2.0" };
    },
    activateProjectFolder: async ({ projectId }) => ({
      status: "activated",
      projectId,
      scope: { mode: "folder", path: "C:\\Users\\sinaa\\OneDrive\\Desktop\\ai main" },
    }),
  };

  const result = await resolveProjectWorkspaceScope({
    workspace,
    userId: "user-1",
    projectId: "ai-main-project",
  });

  assert.equal(result.status, "activated");
  assert.equal(result.scope.path, "C:\\Users\\sinaa\\OneDrive\\Desktop\\ai main");
  assert.equal(globalScopeReads, 0);
});

test("an unbound Project clears the previous Project folder", async () => {
  const result = await resolveProjectWorkspaceScope({
    workspace: {
      activateProjectFolder: async ({ projectId }) => ({
        status: "unbound",
        projectId,
        scope: { mode: "folder", path: "C:\\Users\\sinaa\\rearvy2.0" },
      }),
    },
    userId: "user-1",
    projectId: "ai-main-project",
  });

  assert.equal(result.status, "unbound");
  assert.equal(result.scope.path, "");
});

test("an older desktop bridge clears an unsafe global scope for Project routes", async () => {
  let clearedScope: unknown = null;
  const result = await resolveProjectWorkspaceScope({
    workspace: {
      getScope: async () => ({ mode: "folder", path: "C:\\Users\\sinaa\\rearvy2.0" }),
      setScope: async (scope) => {
        clearedScope = scope;
        return scope;
      },
    },
    userId: "user-1",
    projectId: "ai-main-project",
  });

  assert.deepEqual(clearedScope, { mode: "folder", path: "" });
  assert.equal(result.status, "unsupported");
  assert.equal(result.scope.path, "");
});

test("explicit folder assignment persists the Project binding through Electron", async () => {
  let payload: unknown = null;
  const result = await bindProjectWorkspaceFolder({
    workspace: {
      bindProjectFolder: async (nextPayload) => {
        payload = nextPayload;
        return {
          status: "activated",
          projectId: nextPayload.projectId,
          scope: { mode: "folder", path: nextPayload.path },
        };
      },
    },
    userId: "user-1",
    projectId: "ai-main-project",
    path: "C:\\Users\\sinaa\\OneDrive\\Desktop\\ai main",
  });

  assert.deepEqual(payload, {
    userId: "user-1",
    projectId: "ai-main-project",
    path: "C:\\Users\\sinaa\\OneDrive\\Desktop\\ai main",
  });
  assert.equal(result.scope.path, "C:\\Users\\sinaa\\OneDrive\\Desktop\\ai main");
});

test("rejects a mismatched Project ID from the desktop bridge", async () => {
  await assert.rejects(
    resolveProjectWorkspaceScope({
      workspace: {
        activateProjectFolder: async () => ({
          status: "activated",
          projectId: "another-project",
          scope: { mode: "folder", path: "C:\\safe" },
        }),
      },
      userId: "user-1",
      projectId: "ai-main-project",
    }),
    /invalid Project workspace binding/,
  );
});
