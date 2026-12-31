import test from "node:test";
import assert from "node:assert/strict";
import { activeConnections, recommendServices, shouldOfferComputer } from "./task-recommendations";
import { runBrowserTask } from "@/lib/ai/tools/browser";
import { runComputerTask } from "@/lib/ai/tools/computer-use";
import type { ToolContext } from "@/lib/ai/types";

test("the viewing request recommends both missing sources, with no automatic browser use", () => {
  const question = "Check my Gmail for inquiries in the last 7 days and my Google Calendar availability for a property viewing. Do not guess, create records, book or notify anyone.";
  assert.deepEqual(recommendServices(question, "I'm unable to access your Gmail or Google Calendar."), ["gmail","google_calendar"]);
  assert.equal(shouldOfferComputer(question),false);
  assert.deepEqual(recommendServices("Count inquiries","I cannot access your Gmail."),["gmail"]);
  assert.deepEqual(recommendServices("Check my Google Drive and Slack"),["google_drive","slack"]);
  assert.deepEqual(recommendServices("How do I check Gmail?"),[]);
  assert.deepEqual(recommendServices("Do not use my Gmail. Draft a reply."),[]);
});
test("two inboxes remain separate from Calendar and inactive accounts", () => {
  const list = [
    {id:"one",provider:"gmail",status:"active"},
    {id:"two",provider:"gmail",status:"connected"},
    {id:"three",provider:"gmail",status:"error"},
    {id:"four",provider:"google_calendar",status:"active"},
  ];
  assert.deepEqual(activeConnections(list,"gmail").map(a=>a.id),["one","two"]);
  assert.deepEqual(activeConnections(list,"google_calendar").map(a=>a.id),["four"]);
});
test("interactive work offers a computer, ordinary questions do not", () => {
  for (const task of ["Open example.com","Click the sign-in button","Use the cloud computer to compare listings"]) assert.ok(shouldOfferComputer(task),task);
  for (const task of ["How do I open a browser?", "Do not use the computer", "Search for a property", "Read my emails"]) assert.equal(shouldOfferComputer(task),false,task);
});
test("computer tools pause in interactive chat without changing worker behavior", () => {
  const ctx = { userId:"user", chatId:"chat", adminDb:{} as ToolContext["adminDb"] };
  for (const tool of [runBrowserTask,runComputerTask]) {
    assert.equal(tool(ctx).needsApproval,true);
    assert.equal(tool({...ctx,missionId:"mission"}).needsApproval,false);
  }
});
