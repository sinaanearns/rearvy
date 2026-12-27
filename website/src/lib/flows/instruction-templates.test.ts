import assert from "node:assert/strict";
import test from "node:test";

import { AUTOMATION_COLORS, AUTOMATION_ICONS } from "../../components/automations/automation-icons";
import { buildInstructionDefinition } from "./editor";
import { validateDefinition } from "./graph";
import { INSTRUCTION_TEMPLATES } from "./instruction-templates";
import { nodeRegistry } from "./nodes";
import { toParams } from "./schedule-form";

test("every instruction template builds a valid automation with a known look", () => {
  const ids = new Set<string>();
  for (const template of INSTRUCTION_TEMPLATES) {
    assert.ok(!ids.has(template.id), `duplicate id ${template.id}`);
    ids.add(template.id);
    const definition = buildInstructionDefinition(
      { instructions: template.instructions, access: template.access, notify: true, schedule: toParams(template.schedule) },
      "UTC"
    );
    const report = validateDefinition(definition, { registry: nodeRegistry });
    assert.equal(report.ok, true, `${template.id}: ${report.errors.join(" | ")}`);
    assert.ok(AUTOMATION_ICONS[template.appearance.icon], `${template.id}: unknown icon ${template.appearance.icon}`);
    assert.ok(AUTOMATION_COLORS[template.appearance.color], `${template.id}: unknown color ${template.appearance.color}`);
    assert.ok(template.instructions.length <= 8000);
  }
});
