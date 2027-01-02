const assert = require("node:assert/strict");
const test = require("node:test");
const { verifyDesktopFirebase } = require("./verify-desktop-firebase.cjs");

const env = { NEXT_PUBLIC_FIREBASE_API_KEY: "test-only" };
const project = (projectId) => async () => Response.json({ projectId });

test("accepts the Rearvy project and explicitly configured projects", async () => {
  await verifyDesktopFirebase(env, project("000000000000"));
  await verifyDesktopFirebase(
    { ...env, NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "123" },
    project("123")
  );
});

test("stops packaging for missing, rejected and mismatched keys", async () => {
  await assert.rejects(verifyDesktopFirebase({}), /Set NEXT_PUBLIC_FIREBASE_API_KEY/);
  await assert.rejects(verifyDesktopFirebase(env, async () => new Response(null, { status: 400 })), /rejected/);
  await assert.rejects(verifyDesktopFirebase(env, project("123")), /different Firebase project/);
});

test("does not disclose the URL on network failure", async () => {
  await assert.rejects(verifyDesktopFirebase(env, async (url) => {
    throw new Error(String(url));
  }), (error) => error.message.includes("Could not reach") && !error.message.includes("test-only"));
});
