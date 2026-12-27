import assert from "node:assert/strict";
import test from "node:test";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { InMemoryFirestore } from "@/lib/work/agent/in-memory-firestore";
import { isBusinessPublisherProfile } from "@/lib/rearvy-connectors/publisher-access";
import {
  addBusinessToAccount,
  BusinessAccountError,
  readBusinessAccount,
} from "./business-account";

test("an existing account becomes a business without losing its plan, credits or data", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await db.collection(COLLECTIONS.PROFILES).doc("sina").set({
    full_name: "Sinaan",
    email: "sinaan@example.com",
    plan: "pro",
    credits: 42,
  });

  assert.deepEqual(await readBusinessAccount(db, "sina"), { isBusiness: false, businessName: null });
  await addBusinessToAccount(db, "sina", { businessName: "  myaicrm  " });

  const profile = fake.read(COLLECTIONS.PROFILES, "sina");
  assert.equal(profile?.account_kind, "business");
  assert.equal(profile?.business_name, "myaicrm");
  assert.equal(profile?.plan, "pro");
  assert.equal(profile?.credits, 42);
  assert.equal(profile?.full_name, "Sinaan");
  assert.equal(isBusinessPublisherProfile(profile), true, "the business dashboard and publishing recognise it");
  assert.deepEqual(await readBusinessAccount(db, "sina"), { isBusiness: true, businessName: "myaicrm" });
});

test("setting it up again renames the business and keeps onboarding progress", async () => {
  const fake = new InMemoryFirestore();
  const db = fake.asFirestore();
  await db.collection(COLLECTIONS.PROFILES).doc("sina").set({
    account_kind: "business",
    business_name: "Old",
    business_onboarding_status: "completed",
    business_type: "saas",
  });
  await addBusinessToAccount(db, "sina", { businessName: "New name" });
  const profile = fake.read(COLLECTIONS.PROFILES, "sina");
  assert.equal(profile?.business_name, "New name");
  assert.equal(profile?.business_onboarding_status, "completed");
  assert.equal(profile?.business_type, "saas");
});

test("a business name is required", async () => {
  const db = new InMemoryFirestore().asFirestore();
  for (const businessName of ["", " a ", "x".repeat(121), 7]) {
    await assert.rejects(addBusinessToAccount(db, "sina", { businessName }), BusinessAccountError);
  }
});
