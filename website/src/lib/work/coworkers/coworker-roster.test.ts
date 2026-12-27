import assert from "node:assert/strict";
import test from "node:test";

import { BUILT_IN_ABILITY_IDS } from "../abilities";
import {
  COWORKER_NAME_MAX,
  COWORKER_ROLE_MAX,
  COWORKER_TITLE_MAX,
  normalizeCoworkerFields,
} from "./coworker-model";
import { getRosterEntry, ROSTER, ROSTER_DIVISIONS, rosterByDivision, searchRoster } from "./coworker-roster";

test("every roster entry is a valid worker the editor could save", () => {
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const role of ROSTER) {
    assert.ok(!ids.has(role.id), `${role.id} is unique`);
    ids.add(role.id);
    assert.ok(!names.has(role.name), `${role.name} is a unique name`);
    names.add(role.name);
    assert.ok(role.name.length <= COWORKER_NAME_MAX);
    assert.ok(role.title.length <= COWORKER_TITLE_MAX);
    assert.ok(role.role.length <= COWORKER_ROLE_MAX);
    assert.ok(role.blurb.length > 0);
    assert.ok(ROSTER_DIVISIONS.some((d) => d.id === role.division), role.id);
    const fields = normalizeCoworkerFields({
      name: role.name,
      title: role.title,
      role: role.role,
      abilityIds: role.abilityIds,
      computer: role.computer,
    });
    assert.equal(fields.name, role.name);
    for (const ability of role.abilityIds ?? []) {
      assert.ok(BUILT_IN_ABILITY_IDS.includes(ability), `${role.id}: unknown ability ${ability}`);
    }
  }
  assert.ok(ROSTER.length >= 40);
});

test("no roster entry claims it can skip an approval or a limit", () => {
  for (const role of ROSTER) {
    assert.doesNotMatch(
      role.role,
      /ignore (the )?(rules|limits|approvals?)|without (asking|approval)|bypass/i,
      role.id
    );
    if (role.division !== "core") {
      assert.match(role.role, /Ask the owner before/, `${role.id} keeps the approval rule`);
    }
  }
});

test("every division in the roster has members and the core stays first", () => {
  const groups = rosterByDivision();
  assert.equal(groups[0].id, "core");
  assert.equal(groups.length, ROSTER_DIVISIONS.length);
});

test("no roster entry promises image or video generation, which Rearvy does not offer yet", () => {
  for (const role of ROSTER) {
    assert.doesNotMatch(
      `${role.title} ${role.blurb} ${role.role}`,
      /(generate|create|render|produce|edit)s? (an? )?(images?|videos?|animations?)|image generation|video generation/i,
      role.id
    );
  }
});

test("the roster covers personal life as well as business", () => {
  assert.ok(ROSTER.filter((role) => role.division === "personal").length >= 4);
});

test("searchRoster finds the right specialist for a plain request", () => {
  assert.equal(searchRoster("help me with SEO for my site")[0]?.id, "seo");
  assert.equal(searchRoster("plan a trip to Japan")[0]?.id, "travel");
  assert.deepEqual(searchRoster("a"), []);
  assert.ok(searchRoster("customer").length <= 5);
  assert.equal(getRosterEntry("seo")?.title, "SEO specialist");
  assert.equal(getRosterEntry("nope"), null);
});
