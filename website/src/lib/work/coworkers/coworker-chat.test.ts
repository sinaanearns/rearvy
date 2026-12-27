import assert from "node:assert/strict";
import test from "node:test";
import { isSlaveWorkspaceRequest, shouldOfferSlaveAssignment } from "./coworker-chat";
test("work requests offer the master, a new slave, existing workers or a team", () => {
  for (const prompt of ["Build a dropshipping platform with a supplier catalog.", "I want to create a website for my business", "Maria, set up an online store for me", "Assign this supplier research to my slaves"]) assert.equal(shouldOfferSlaveAssignment(prompt), true, prompt);
  for (const prompt of ["How can I build a dropshipping platform?", "Explain how to create a website", "For example, build a dropshipping platform", "What is dropshipping?", "Hi Maria", "Show my slaves"]) assert.equal(shouldOfferSlaveAssignment(prompt), false, prompt);
});
test("Maria and chat can find the real roster and group controls", () => {
  assert.equal(isSlaveWorkspaceRequest("Maria, show my slaves"), true);
  assert.equal(isSlaveWorkspaceRequest("Breed two slaves together"), true);
  assert.equal(isSlaveWorkspaceRequest("Show my websites"), false);
});
