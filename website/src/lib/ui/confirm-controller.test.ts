import assert from "node:assert/strict";
import test from "node:test";

import {
  createConfirmController,
  type PendingConfirm,
} from "@/lib/ui/confirm-controller";

function makeController() {
  const seen: Array<PendingConfirm | null> = [];
  const controller = createConfirmController((pending) => seen.push(pending));
  return { controller, seen };
}

test("confirming resolves true and closes the dialog", async () => {
  const { controller, seen } = makeController();

  const answer = controller.request({ title: "Delete it?" });
  assert.equal(controller.current?.title, "Delete it?");

  controller.settle(true);

  assert.equal(await answer, true);
  assert.equal(controller.current, null);
  assert.deepEqual(
    seen.map((entry) => entry?.title ?? null),
    ["Delete it?", null]
  );
});

test("dismissing resolves false instead of leaving the caller waiting", async () => {
  const { controller } = makeController();

  const answer = controller.request({ title: "Delete it?" });
  controller.settle(false);

  assert.equal(await answer, false);
  assert.equal(controller.current, null);
});

test("a superseding request resolves the earlier one false exactly once", async () => {
  const { controller } = makeController();

  let firstResolutions = 0;
  const first = controller.request({ title: "First" }).then((value) => {
    firstResolutions += 1;
    return value;
  });

  const second = controller.request({ title: "Second" });
  assert.equal(controller.current?.title, "Second");

  assert.equal(await first, false);

  controller.settle(true);
  assert.equal(await second, true);
  assert.equal(firstResolutions, 1);
});

test("settling twice does not resolve a stale request again", async () => {
  const { controller, seen } = makeController();

  const answer = controller.request({ title: "Delete it?" });
  controller.settle(true);
  // A double click, or a close event firing after the confirm button.
  controller.settle(false);

  assert.equal(await answer, true);
  assert.equal(controller.current, null);
  assert.equal(
    seen.filter((entry) => entry === null).length,
    1,
    "the closed state should only be published once"
  );
});

test("settling with nothing open is a no-op", () => {
  const { controller, seen } = makeController();

  controller.settle(true);

  assert.equal(controller.current, null);
  assert.deepEqual(seen, []);
});

test("request options are carried through to the open dialog", () => {
  const { controller } = makeController();

  void controller.request({
    title: "Delete “Revenue Engine”?",
    description: "This cannot be undone.",
    confirmLabel: "Delete permanently",
    cancelLabel: "Keep it",
    destructive: true,
  });

  assert.equal(controller.current?.description, "This cannot be undone.");
  assert.equal(controller.current?.confirmLabel, "Delete permanently");
  assert.equal(controller.current?.cancelLabel, "Keep it");
  assert.equal(controller.current?.destructive, true);
});
