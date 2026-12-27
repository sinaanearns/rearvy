import assert from "node:assert/strict";
import test from "node:test";
import { serviceAudienceAllows } from "./service-audience.ts";

const unlisted = { status: "unlisted" as const, owner_user_id: "owner" };

test("a published service is open to everyone", async () => {
  assert.equal(await serviceAudienceAllows({ ...unlisted, status: "published" }, "stranger"), true);
});

test("an unlisted service is open to its owner and nobody else", async () => {
  assert.equal(await serviceAudienceAllows(unlisted, "owner"), true);
  assert.equal(await serviceAudienceAllows(unlisted, "stranger"), false);
});

test("draft, submitted and rejected services are open to no one through the runtime", async () => {
  for (const status of ["draft", "submitted", "rejected"] as const) {
    assert.equal(await serviceAudienceAllows({ ...unlisted, status }, "owner"), false);
  }
});
