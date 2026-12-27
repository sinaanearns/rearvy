import assert from "node:assert/strict";
import test from "node:test";

import { interpretInstruction, wordsOf, type OpenTask } from "./coworker-instruct";

const task = (id: string, title: string, status: OpenTask["status"] = "active", objective = title): OpenTask => ({
  id,
  title,
  objective,
  status,
  version: 1,
});

const sales = task("t_sales", "do my sales", "active", "Do my sales. Keep working on this on your own until I stop you.");
const promo = task("t_promo", "do my promo", "active", "Do my promo and marketing campaigns.");
const investors = task("t_inv", "find me investors for rearvy");

test("a new goal is added next to the existing ones", () => {
  for (const text of [
    "do my promo",
    "i want you to find me investors for rearvy",
    "write a weekly newsletter about our launch",
    "can you find 20 podcasts that would feature us?",
    "find investors, ignore anyone based in India or the UK because they cannot invest",
    "please research competitors",
  ]) {
    assert.deepEqual(interpretInstruction(text, [sales]), { kind: "add" }, text);
  }
});

test("questions are answered and never change a task", () => {
  for (const text of [
    "what happened",
    "what is the status?",
    "how is the sales work going",
    "did you send anything yet?",
    "tell me what you did today",
    "any update",
    "why did it stop",
  ]) {
    assert.deepEqual(interpretInstruction(text, [sales, promo]), { kind: "answer" }, text);
  }
});

test("removing a task by name leaves the others", () => {
  for (const text of [
    "promo no need",
    "remove promo",
    "cancel the promo task",
    "stop working on promo",
    "forget about the promo",
    "I don't need promo anymore",
    "no need for promo",
  ]) {
    assert.deepEqual(interpretInstruction(text, [sales, promo]), { kind: "remove", taskIds: ["t_promo"], all: false }, text);
  }
  assert.deepEqual(interpretInstruction("drop the sales one", [sales, promo]), { kind: "remove", taskIds: ["t_sales"], all: false });
});

test("a word in the objective alone still finds the task, but the title wins", () => {
  const marketing = task("t_m", "grow the brand", "active", "Run promo and marketing campaigns");
  assert.deepEqual(interpretInstruction("remove marketing", [sales, marketing]), { kind: "remove", taskIds: ["t_m"], all: false });
  const both = interpretInstruction("remove promo", [task("a", "promo emails"), task("b", "weekly report", "active", "include promo numbers")]);
  assert.deepEqual(both, { kind: "remove", taskIds: ["a"], all: false });
});

test("'all' removes every open task", () => {
  assert.deepEqual(interpretInstruction("remove all", [sales, promo]), { kind: "remove", taskIds: ["t_sales", "t_promo"], all: true });
  assert.deepEqual(interpretInstruction("cancel everything", [sales, promo]), { kind: "remove", taskIds: ["t_sales", "t_promo"], all: true });
});

test("anything unclear asks instead of removing", () => {
  assert.deepEqual(interpretInstruction("remove it", [sales, promo]), { kind: "clarify", reason: "no_match" });
  assert.deepEqual(interpretInstruction("stop", [sales, promo]), { kind: "clarify", reason: "no_match" });
  assert.deepEqual(interpretInstruction("remove the task about taxes", [sales, promo]), { kind: "clarify", reason: "no_match" });
  const twins = [task("a", "email leads"), task("b", "email customers")];
  assert.deepEqual(interpretInstruction("remove email", twins), { kind: "clarify", reason: "several_match" });
  assert.deepEqual(interpretInstruction("remove it", []), { kind: "clarify", reason: "nothing_to_remove" });
});

test("a single open task can be removed without naming it", () => {
  assert.deepEqual(interpretInstruction("remove it", [investors]), { kind: "remove", taskIds: ["t_inv"], all: false });
  assert.deepEqual(interpretInstruction("no need", [investors]), { kind: "remove", taskIds: ["t_inv"], all: false });
});

test("naming two tasks removes both", () => {
  assert.deepEqual(interpretInstruction("remove promo and sales", [sales, promo, investors]), {
    kind: "remove",
    taskIds: ["t_sales", "t_promo"],
    all: false,
  });
});

test("finished and removed tasks are never matched", () => {
  const done = task("t_done", "do my promo", "completed");
  const gone = task("t_gone", "do my promo", "canceled");
  assert.deepEqual(interpretInstruction("remove promo", [done, gone, sales]), { kind: "clarify", reason: "no_match" });
  assert.deepEqual(interpretInstruction("remove promo", [done, gone]), { kind: "clarify", reason: "nothing_to_remove" });
});

test("telling it not to forget something is new work, not a removal", () => {
  assert.deepEqual(interpretInstruction("don't forget to email Sam about the promo", [sales, promo]), { kind: "add" });
});

test("wordsOf drops filler and plurals", () => {
  assert.deepEqual(wordsOf("Remove the promos and the tasks please"), ["promo"]);
});
