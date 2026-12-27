import assert from "node:assert/strict";
import test from "node:test";

import { draftPlaybookFromWork } from "./from-work";
import { renderPlaybook } from "./playbooks";

test("a finished task becomes an ordered playbook draft without filler steps or repeats", () => {
  const draft = draftPlaybookFromWork("Weekly competitor brief", [
    { title: "Look up today's date", tool: "getCurrentDate" },
    { title: "Search the web for competitor news", tool: "searchWeb" },
    { title: "Read the three most relevant pages", tool: "fetchWebPage" },
    { title: "Search the web for competitor news", tool: "searchWeb" },
    { title: "Write the brief and save it as a document", tool: "createDocument" },
  ])!;
  assert.deepEqual(draft.steps, ["Search the web for competitor news", "Read the three most relevant pages", "Write the brief and save it as a document"]);
  assert.equal(draft.title, "Weekly competitor brief");
  assert.match(draft.whenToUse, /Weekly competitor brief/);
  assert.match(renderPlaybook(draft, "Rearvy"), /1\. Search the web/, "the draft is a valid playbook");
});

test("secrets in step titles are redacted, and a task with fewer than two real steps is not a playbook", () => {
  const draft = draftPlaybookFromWork("Log in and export", [
    { title: "Open the portal and sign in with password: hunter2hunter2", tool: "runBrowserTask" },
    { title: "Export the monthly report", tool: "runBrowserTask" },
  ])!;
  assert.doesNotMatch(draft.steps.join(" "), /hunter2hunter2/);
  assert.equal(draftPlaybookFromWork("One step", [{ title: "Do it", tool: "searchWeb" }]), null);
  assert.equal(draftPlaybookFromWork("Only filler", [{ title: "Today", tool: "getCurrentDate" }, { title: "Ask", tool: "askUser" }]), null);
});
