import assert from "node:assert/strict";
import test from "node:test";

import type { ToolContext } from "../types";
import {
  acceptRealEstateInquirySuggestionTool,
  confirmRealEstateViewing,
  dismissRealEstateInquirySuggestionTool,
  getRealEstateContactBrief,
  getRealEstateDailyBriefing,
  getRealEstateInquirySuggestions,
  getRealEstateWorkspaces,
  linkRealEstateGmailThread,
  matchRealEstateProperties,
  proposeRealEstateViewing,
  reviewRealEstateViewingConfirmation,
  saveRealEstateContactTool,
  saveRealEstatePropertyTool,
  searchRealEstateProperties,
} from "./real-estate";

const context = {
  userId: "test-user",
  adminDb: {} as ToolContext["adminDb"],
} satisfies ToolContext;

test("real estate chat tools export valid AI SDK tool definitions", () => {
  const readTools = [
    getRealEstateWorkspaces(context),
    getRealEstateDailyBriefing(context),
    searchRealEstateProperties(context),
    getRealEstateContactBrief(context),
    matchRealEstateProperties(context),
    getRealEstateInquirySuggestions(context),
    reviewRealEstateViewingConfirmation(context),
  ];
  const writeTools = [
    saveRealEstateContactTool(context),
    saveRealEstatePropertyTool(context),
    linkRealEstateGmailThread(context),
    proposeRealEstateViewing(context),
    acceptRealEstateInquirySuggestionTool(context),
    dismissRealEstateInquirySuggestionTool(context),
    confirmRealEstateViewing(context),
  ];

  for (const definition of [...readTools, ...writeTools]) {
    assert.equal(typeof definition.description, "string");
    assert.equal(typeof definition.execute, "function");
  }
  for (const definition of writeTools) {
    assert.equal(definition.needsApproval, true);
  }
});
