import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

/**
 * Copy and wiring tests for the autopilot surface.
 *
 * These read source rather than render, matching mission-product-copy.test.ts.
 * The point is not that the words are pretty: each assertion below pins a claim
 * the UI makes about what the agent may do unattended, and a wrong claim here
 * costs the user money rather than just looking untidy.
 */
const websiteRoot = process.cwd();

async function readSource(...segments: string[]) {
  return readFile(path.join(websiteRoot, ...segments), "utf8");
}

const setupForm = () =>
  readSource("src", "components", "work", "mission-setup-form.tsx");
const missionList = () =>
  readSource("src", "components", "work", "mission-list.tsx");
const missionRoute = () =>
  readSource("src", "app", "api", "work", "missions", "[id]", "route.ts");

test("the supervised approval promise survives beside the autopilot copy", async () => {
  const source = await setupForm();

  // The supervised wording is unchanged, so a mission that still asks keeps
  // saying exactly what it asks about.
  assert.match(
    source,
    /Writes,\s+publishing, and financial actions require exact approval\./
  );
  assert.match(
    source,
    /Destructive,\s+credential, and administrative actions are denied\./
  );
});

test("autopilot copy promises approval for outbound, public, and financial actions", async () => {
  const source = await setupForm();

  assert.match(source, /between check-ins/i);
  assert.match(
    source,
    /Writes, publishing, and financial\s+actions still require exact approval\./
  );
  // Autopilot no longer runs those unasked, so the old promise must be gone.
  assert.doesNotMatch(source, /nothing else pauses to ask/i);
  assert.doesNotMatch(source, /not a prompt\./);
  // The denied three are denied in both modes, so the autopilot branch has to
  // repeat them rather than let the supervised branch carry the claim.
  assert.match(
    source,
    /Destructive, credential,\s+and administrative actions are denied\./
  );
});

test("saving an autopilot mission is not represented as starting it", async () => {
  const source = await setupForm();

  assert.match(
    source,
    /Saving only creates the\s+mission; it does nothing until you authorize the run\./
  );
});

test("the spending cap explains that zero forbids spending rather than unbounding it", async () => {
  const source = await setupForm();

  // accountMissionBudget treats external_spend_limit_cents 0 as
  // `zeroMeansProhibited`, the opposite of every other budget dimension.
  // Labelling this "0 for no limit" would be the one copy error here that
  // actually costs money, so pin the real semantics.
  assert.match(source, /\$0 means the mission cannot spend at all/);
  assert.doesNotMatch(source, /0 for (?:no limit|unlimited)/i);
  assert.match(source, /form\.externalSpendBudgetDollars/);
});

test("the revenue template leaves approval to the platform floor, not a non-goal", async () => {
  const source = await setupForm();

  // Approval before any send, publish, or spend is enforced where actions
  // execute, so the template does not need to restate it as a non-goal.
  assert.doesNotMatch(
    source,
    /Do not send, publish, or spend anything without my exact approval\./
  );
  assert.match(source, /autonomy: "autopilot"/);
  assert.match(source, /objectiveMode: "revenue"/);
  assert.match(
    source,
    /Do not report projected or estimated income as money actually earned\./
  );
});

test("authorizing echoes both live ceilings back from the contract in cents", async () => {
  const source = await readSource(
    "src",
    "components",
    "work",
    "autonomous-agent-page.tsx"
  );

  // The server compares these against the mission's live budget and throws on a
  // mismatch. Reading them off the form in dollars instead of off the contract
  // in cents would fail every authorization.
  assert.match(
    source,
    /acknowledgedModelCostLimitCents:\s*\n?\s*mission\.budget\.model_cost_limit_cents/
  );
  assert.match(
    source,
    /acknowledgedExternalSpendLimitCents:\s*\n?\s*mission\.budget\.external_spend_limit_cents/
  );
});

test("revoking sends no acknowledged ceilings", async () => {
  const source = await readSource(
    "src",
    "components",
    "work",
    "autonomous-agent-page.tsx"
  );

  // Revocation must never be gated on matching a ceiling: a stale screen has to
  // still be able to stop a running mission.
  assert.match(source, /\{ action, expectedVersion: mission\.version \}/);
});

test("the authorize dialog names the spend ceiling before consent", async () => {
  const source = await missionList();

  assert.match(source, /Let “\$\{mission\.title\}” keep working between check-ins\?/);
  assert.match(source, /still wait for your exact approval before any write, publish, or financial action/);
  assert.match(source, /mission\.budget\.external_spend_limit_cents/);
  assert.match(
    source,
    /Destructive, credential, and administrative actions stay blocked\./
  );
});

test("an autopilot mission without a valid grant is shown as stopped", async () => {
  const source = await missionList();

  // A voided grant (contract edit, raised ceiling) stops the mission. Without
  // this the owner sees only a cycle count that quietly stopped moving.
  assert.match(source, /describeMissionAutopilotBlock\(mission\)/);
  assert.match(source, /It will not run until you authorize it\./);
  assert.match(source, /isMissionAutopilotAuthorized\(mission\)/);
});

test("the route sends authorization actions to the store, not the control path", async () => {
  const source = await missionRoute();

  // controlWorkMission only accepts pause/resume/cancel; authorize and revoke
  // carry acknowledged ceilings and have to reach setWorkMissionAutopilot.
  assert.match(source, /setWorkMissionAutopilot/);
  assert.match(source, /mutation\.action === "authorize_autopilot"/);
  assert.match(source, /mutation\.action === "revoke_autopilot"/);
  assert.match(
    source,
    /acknowledgedModelCostLimitCents:\s*\n?\s*mutation\.acknowledgedModelCostLimitCents/
  );
  assert.match(
    source,
    /acknowledgedExternalSpendLimitCents:\s*\n?\s*mutation\.acknowledgedExternalSpendLimitCents/
  );
});
