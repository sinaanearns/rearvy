import assert from "node:assert/strict";
import test from "node:test";
import { readMissionListDetails } from "./mission-list-view";

test("roster refreshes preserve pending approvals without reading unused plans or cycles", async () => {
  let approvalReads = 0;
  const result = await readMissionListDetails("roster", {
    plans: async () => { throw new Error("Plans must not be fetched by roster polling"); },
    cycles: async () => { throw new Error("Cycles must not be fetched by roster polling"); },
    actionRequests: async () => { approvalReads++; return ["pending-approval"]; },
  });
  assert.deepEqual(result, { plans: [], cycles: [], actionRequests: ["pending-approval"] });
  assert.equal(approvalReads, 1);
});

test("existing clients keep the full mission details response", async () => {
  assert.deepEqual(await readMissionListDetails(null, {
    plans: async () => ["plan"], cycles: async () => ["cycle"], actionRequests: async () => ["approval"],
  }), { plans: ["plan"], cycles: ["cycle"], actionRequests: ["approval"] });
});
