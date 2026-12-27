import assert from "node:assert/strict";
import test from "node:test";

import {
  buildDriveQuery,
  escapeDriveQueryValue,
  normalizeDriveFile,
  resolveDriveReadStrategy,
} from "./client";

test("a Drive file resource normalizes into a complete record", () => {
  const file = normalizeDriveFile({
    id: "file_1",
    name: "Q3 plan",
    mimeType: "application/vnd.google-apps.document",
    size: "2048",
    modifiedTime: "2026-08-20T10:00:00.000Z",
    createdTime: "2026-08-01T10:00:00.000Z",
    webViewLink: "https://docs.google.com/document/d/file_1",
    owners: [{ emailAddress: "alice@example.com" }],
    shared: true,
    trashed: false,
  });
  assert.equal(file?.id, "file_1");
  assert.equal(file?.name, "Q3 plan");
  assert.equal(file?.size, 2048);
  assert.deepEqual(file?.owners, ["alice@example.com"]);
  assert.equal(file?.shared, true);
  assert.equal(file?.folder, false);
});

test("a partial or malformed resource degrades instead of throwing", () => {
  assert.equal(normalizeDriveFile(null), null);
  assert.equal(normalizeDriveFile({ name: "no id" }), null);
  const minimal = normalizeDriveFile({ id: "file_2" });
  assert.equal(minimal?.name, "Untitled");
  assert.equal(minimal?.mimeType, "application/octet-stream");
  assert.equal(minimal?.size, null);
  assert.deepEqual(minimal?.owners, []);
});

test("a folder is identified by its mime type", () => {
  const folder = normalizeDriveFile({
    id: "folder_1",
    name: "Reports",
    mimeType: "application/vnd.google-apps.folder",
  });
  assert.equal(folder?.folder, true);
});

test("query values are escaped so a filename cannot inject query terms", () => {
  assert.equal(escapeDriveQueryValue("O'Brien"), "O\\'Brien");
  assert.equal(escapeDriveQueryValue("back\\slash"), "back\\\\slash");
  const query = buildDriveQuery({ query: "' or name contains '" });
  assert.ok(!query.includes("' or name contains '"));
  assert.ok(query.includes("\\'"));
});

test("a default query excludes trashed files", () => {
  assert.equal(buildDriveQuery(), "trashed = false");
  assert.equal(buildDriveQuery({ includeTrashed: true }), "");
});

test("search filters combine into one expression", () => {
  const query = buildDriveQuery({
    query: "roadmap",
    folderId: "folder_1",
    mimeType: "text/plain",
    modifiedAfter: "2026-08-01T00:00:00.000Z",
  });
  assert.ok(query.includes("trashed = false"));
  assert.ok(query.includes("name contains 'roadmap'"));
  assert.ok(query.includes("'folder_1' in parents"));
  assert.ok(query.includes("mimeType = 'text/plain'"));
  assert.ok(query.includes("modifiedTime > '2026-08-01T00:00:00.000Z'"));
});

test("an invalid modified-after date is dropped rather than sent", () => {
  const query = buildDriveQuery({ modifiedAfter: "not-a-date" });
  assert.ok(!query.includes("modifiedTime"));
});

test("Google-native documents are exported, not downloaded", () => {
  assert.deepEqual(
    resolveDriveReadStrategy("application/vnd.google-apps.document"),
    { kind: "export", exportMimeType: "text/plain" }
  );
  assert.deepEqual(
    resolveDriveReadStrategy("application/vnd.google-apps.spreadsheet"),
    { kind: "export", exportMimeType: "text/csv" }
  );
});

test("text files download directly and binaries are refused", () => {
  assert.equal(resolveDriveReadStrategy("text/plain").kind, "download");
  assert.equal(resolveDriveReadStrategy("text/markdown").kind, "download");
  assert.equal(resolveDriveReadStrategy("application/json").kind, "download");
  assert.equal(resolveDriveReadStrategy("image/png").kind, "unsupported");
  assert.equal(resolveDriveReadStrategy("application/pdf").kind, "unsupported");
  assert.equal(
    resolveDriveReadStrategy("application/vnd.google-apps.folder").kind,
    "unsupported"
  );
});
