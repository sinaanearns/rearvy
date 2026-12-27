import assert from "node:assert/strict";
import test from "node:test";

import { parseMissionSetupCatalog } from "./mission-catalog";

test("mission setup catalog accepts only valid user-visible selectable records", () => {
  const result = parseMissionSetupCatalog({
    projects: {
      projects: [
        { id: "project_1", name: "Launch plan" },
        { id: "", name: "Invalid" },
      ],
    },
    memories: {
      memories: [
        {
          id: "memory_1",
          memory_type: "preference",
          content: "Prefers concise client proposals with evidence.",
        },
        { id: "memory_2", content: "" },
      ],
    },
    profile: {
      profile: {
        skills: ["Consulting", " Product strategy ", "Consulting", 42],
        timezone: "Asia/Calcutta",
      },
    },
    skills: {
      mcpServers: [
        { id: "mcp_1", name: "Private CRM", is_active: true },
        { id: "mcp_2", name: "Disabled", is_active: false },
      ],
    },
  });

  assert.deepEqual(result.catalog.projects, [
    { id: "project_1", name: "Launch plan" },
  ]);
  assert.deepEqual(result.catalog.memories, [
    {
      id: "memory_1",
      label: "preference: Prefers concise client proposals with evidence.",
    },
    { id: "memory_2", label: "Saved memory" },
  ]);
  assert.deepEqual(result.catalog.profileSkills, [
    "Consulting",
    "Product strategy",
  ]);
  assert.deepEqual(result.catalog.mcpServers, [
    { id: "mcp_1", name: "Private CRM" },
  ]);
  assert.equal(result.timezone, "Asia/Calcutta");
});

test("mission setup catalog fails closed for malformed payloads and timezone", () => {
  const result = parseMissionSetupCatalog({
    projects: { projects: "all" },
    memories: null,
    profile: { profile: { skills: "everything", timezone: "not/a-zone" } },
    skills: { mcpServers: [{ id: "server", name: "Unknown state" }] },
  });

  assert.deepEqual(result.catalog, {
    projects: [],
    memories: [],
    profileSkills: [],
    mcpServers: [],
  });
  assert.equal(result.timezone, "UTC");
});
