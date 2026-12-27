import assert from "node:assert/strict";
import test from "node:test";

import { BUILT_IN_ABILITY_IDS } from "../abilities";
import {
  COWORKER_NAME_MAX,
  COWORKER_ROLE_MAX,
  COWORKER_TITLE_MAX,
  normalizeCoworkerFields,
} from "./coworker-model";
import { CEO_JOB_TEMPLATES, JOB_TEMPLATES, ROLE_PRESETS } from "./coworker-presets";

test("every role preset is a valid worker the editor could save", () => {
  const ids = new Set<string>();
  for (const preset of ROLE_PRESETS) {
    assert.ok(!ids.has(preset.id), `${preset.id} is unique`);
    ids.add(preset.id);
    assert.ok(preset.name.length <= COWORKER_NAME_MAX);
    assert.ok(preset.title.length <= COWORKER_TITLE_MAX);
    assert.ok(preset.role.length <= COWORKER_ROLE_MAX);
    // The same validation the API applies to a hand-typed worker.
    const fields = normalizeCoworkerFields({
      name: preset.name,
      title: preset.title,
      role: preset.role,
      abilityIds: preset.abilityIds,
      computer: preset.computer,
    });
    assert.equal(fields.name, preset.name);
    for (const ability of preset.abilityIds ?? []) {
      assert.ok(BUILT_IN_ABILITY_IDS.includes(ability), `${preset.id}: unknown ability ${ability}`);
    }
  }
  assert.ok(ROLE_PRESETS.length >= 6);
});

test("no role preset claims it can skip an approval or a limit", () => {
  for (const preset of ROLE_PRESETS) {
    assert.doesNotMatch(
      preset.role,
      /ignore (the )?(rules|limits|approvals?)|without (asking|approval)|bypass/i,
      preset.id
    );
  }
});

test("job templates are usable as instructions as they stand", () => {
  const ids = new Set<string>();
  for (const job of JOB_TEMPLATES) {
    assert.ok(!ids.has(job.id));
    ids.add(job.id);
    assert.ok(job.label.length > 0 && job.label.length <= 40, job.id);
    assert.ok(job.instruction.length >= 20, `${job.id} is long enough to be a mission objective`);
  }
});

test("the Boss's executive jobs are usable as instructions as they stand", () => {
  const ids = new Set<string>(JOB_TEMPLATES.map((job) => job.id));
  for (const job of CEO_JOB_TEMPLATES) {
    assert.ok(!ids.has(job.id), `${job.id} is unique`);
    ids.add(job.id);
    assert.ok(job.label.length > 0 && job.label.length <= 40, job.id);
    assert.ok(job.instruction.length >= 20, job.id);
  }
});
