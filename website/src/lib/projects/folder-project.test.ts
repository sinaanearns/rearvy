import assert from "node:assert/strict";
import test from "node:test";
import {
  buildFolderProjectIdentity,
  selectFolderProjectCandidate,
} from "./folder-project";

test("folder project identity is stable across Windows case and separators", () => {
  const first = buildFolderProjectIdentity("user-1", "C:\\Users\\Sinaan\\rearvy2.0\\");
  const second = buildFolderProjectIdentity("user-1", "c:/users/sinaan/rearvy2.0");

  assert.equal(first.workspaceKey, second.workspaceKey);
  assert.equal(first.projectId, second.projectId);
  assert.equal(first.folderName, "rearvy2.0");
});

test("folder project identity is isolated by user", () => {
  const first = buildFolderProjectIdentity("user-1", "C:\\work\\rearvy");
  const second = buildFolderProjectIdentity("user-2", "C:\\work\\rearvy");

  assert.notEqual(first.workspaceKey, second.workspaceKey);
  assert.notEqual(first.projectId, second.projectId);
});

test("relative folder paths are rejected", () => {
  assert.throws(
    () => buildFolderProjectIdentity("user-1", "projects/rearvy"),
    /must be absolute/
  );
});

test("an existing exact folder binding is reused before a name match", () => {
  const identity = buildFolderProjectIdentity("user-1", "C:\\work\\rearvy");
  const result = selectFolderProjectCandidate(
    [
      { id: "manual", name: "rearvy" },
      { id: "bound", name: "Different label", workspace_key: identity.workspaceKey },
    ],
    identity
  );

  assert.equal(result?.id, "bound");
});

test("a unique unbound exact-name project is adopted", () => {
  const identity = buildFolderProjectIdentity("user-1", "C:\\work\\Rearvy");
  const result = selectFolderProjectCandidate(
    [{ id: "manual", name: "rearvy", workspace_key: null }],
    identity
  );

  assert.equal(result?.id, "manual");
});

test("ambiguous name matches are not guessed", () => {
  const identity = buildFolderProjectIdentity("user-1", "C:\\work\\rearvy");
  const result = selectFolderProjectCandidate(
    [
      { id: "first", name: "rearvy" },
      { id: "second", name: "Rearvy" },
    ],
    identity
  );

  assert.equal(result, null);
});
