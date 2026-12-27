import assert from "node:assert/strict";
import { test } from "node:test";
import { getFederatedSignInError } from "./federated-sign-in";

test("closing a provider window lets the user retry without an error", () => {
  assert.equal(getFederatedSignInError({ code: "auth/popup-closed-by-user" }, "google"), null);
  assert.equal(getFederatedSignInError({ code: "auth/cancelled-popup-request" }, "apple"), null);
});

test("provider errors keep credentials out of messages and explain how to recover", () => {
  assert.match(getFederatedSignInError({ code: "auth/popup-blocked" }, "google") ?? "", /Allow pop-ups.*Google/);
  assert.match(getFederatedSignInError({ code: "auth/operation-not-allowed" }, "apple") ?? "", /Apple sign-in is unavailable/);
  assert.match(getFederatedSignInError({ code: "auth/account-exists-with-different-credential" }, "apple") ?? "", /original method/);
  assert.equal(
    getFederatedSignInError(new Error("private provider response"), "google"),
    "Unable to continue with Google. Try again or use another sign-in method.",
  );
});
