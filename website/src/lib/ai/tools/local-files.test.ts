import assert from "node:assert/strict";
import test from "node:test";
import type { ToolContext } from "../types";
import { findLocalFiles } from "./local-files";

type Executable = {
  execute: (input: unknown, options: unknown) => Promise<Record<string, unknown>>;
  inputSchema: { safeParse: (input: unknown) => { success: boolean; data?: Record<string, unknown> } };
  needsApproval?: unknown;
};

const desktop = { userId: "u1", adminDb: {} as ToolContext["adminDb"], isDesktopApp: true } satisfies ToolContext;
const web = { userId: "u1", adminDb: {} as ToolContext["adminDb"], isDesktopApp: false } satisfies ToolContext;
const run = (ctx: ToolContext, input: unknown) =>
  (findLocalFiles(ctx) as unknown as Executable).execute(input, { toolCallId: "t", messages: [] });

test("the tool refuses outside the desktop app", async () => {
  const result = await run(web, { query: "tax", limit: 10 });
  assert.equal(result.ok, false);
  assert.match(String(result.error), /desktop app/);
});

test("a search with nothing to go on is turned away instead of listing the disk", async () => {
  const result = await run(desktop, { limit: 10 });
  assert.equal(result.ok, false);
  assert.match(String(result.error), /name to look for/);
});

test("the input schema accepts known folders only and cannot be pointed at an arbitrary path", () => {
  const schema = (findLocalFiles(desktop) as unknown as Executable).inputSchema;
  assert.equal(schema.safeParse({ query: "tax", folders: ["documents"] }).success, true);
  assert.equal(schema.safeParse({ query: "tax", folders: ["C:\\Windows"] }).success, false);
  // An extra "path" key is not part of the schema, so it never reaches execute().
  const parsed = schema.safeParse({ query: "tax", path: "C:\\" });
  assert.equal(parsed.success, true);
  assert.equal("path" in (parsed.data ?? {}), false);
  assert.equal(schema.safeParse({ query: "tax", extensions: ["pdf", "../x"] }).success, false);
  assert.equal(schema.safeParse({ query: "x".repeat(500) }).success, false);
});

test("it is read-only and needs no approval", () => {
  assert.equal((findLocalFiles(desktop) as unknown as Executable).needsApproval, undefined);
});
