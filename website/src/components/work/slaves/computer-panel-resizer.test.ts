import assert from "node:assert/strict";
import test from "node:test";

import { MIN_COMPUTER_WIDTH, clampComputerWidth } from "./computer-panel-resizer";

test("the computer panel never gets narrower than its minimum or crushes the chat", () => {
  assert.equal(clampComputerWidth(100, 1600), MIN_COMPUTER_WIDTH);
  assert.equal(clampComputerWidth(700.4, 1600), 700);
  // A 1600px row keeps 420px for the rail and chat.
  assert.equal(clampComputerWidth(1500, 1600), 1180);
  // A row too narrow for both still gives the panel its minimum.
  assert.equal(clampComputerWidth(900, 500), MIN_COMPUTER_WIDTH);
});
