import assert from "node:assert/strict";
import test from "node:test";
import {
  MARIA_FIRST_RUN_GREETING,
  MARIA_GREETING_STORAGE_KEY,
  markMariaGreetingSpoken,
  prepareMariaSpeechText,
  releaseMariaGreeting,
  reserveMariaGreeting,
} from "./maria-speech";

function createStorage(initialValue?: string) {
  const values = new Map<string, string>();
  if (initialValue) values.set(MARIA_GREETING_STORAGE_KEY, initialValue);

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

test("Maria's first-run greeting is reserved once and marked only after speech starts", () => {
  const storage = createStorage();
  const reservation = reserveMariaGreeting(storage, 100);

  assert.ok(reservation);
  assert.match(MARIA_FIRST_RUN_GREETING, /Hello, I'm Maria/);
  assert.equal(reserveMariaGreeting(storage, 101), null);

  markMariaGreetingSpoken(storage, reservation);

  assert.equal(storage.getItem(MARIA_GREETING_STORAGE_KEY), "spoken");
  assert.equal(reserveMariaGreeting(storage, 102), null);
});

test("an abandoned greeting reservation can be retried after its timeout", () => {
  const storage = createStorage("pending:100:old");

  assert.notEqual(reserveMariaGreeting(storage, 31_000), null);
});

test("a failed greeting can release only its own reservation", () => {
  const storage = createStorage();
  const reservation = reserveMariaGreeting(storage, 100);

  assert.ok(reservation);
  releaseMariaGreeting(storage, reservation);
  assert.equal(storage.getItem(MARIA_GREETING_STORAGE_KEY), null);
});

test("Maria's spoken answer strips markdown and leaves code blocks on screen", () => {
  assert.equal(
    prepareMariaSpeechText("### Here\nUse `npm run dev` [docs](https://example.com)\n```js\nconsole.log(1)\n```"),
    "Here Use npm run dev docs Code example is shown on screen."
  );
});

test("spoken answers are kept to a readable length", () => {
  const result = prepareMariaSpeechText("a".repeat(2_000));

  assert.equal(result.length, 1_400);
  assert.ok(result.endsWith("I left the rest of my answer on screen."));
});
