import assert from "node:assert/strict";
import test from "node:test";
import { listAiActivity } from "./ai-activity-store";
import { InMemoryFirestore } from "../work/agent/in-memory-firestore";
import { COLLECTIONS } from "../firebase/schema";

test("activity pagination fetches only the requested older page for its owner", async () => {
  const db = new InMemoryFirestore();
  for (let day = 1; day <= 28; day++) {
    await db.collection(COLLECTIONS.AI_ACTIVITY).doc(`day${day}`).set({
      user_id: "owner", kind: "task", title: `Task ${day}`, status: "done", source: "chat",
      created_at: `2026-09-${String(day).padStart(2, "0")}T00:00:00.000Z`,
    });
  }
  await db.collection(COLLECTIONS.AI_ACTIVITY).doc("foreign").set({ user_id: "other", kind: "task", title: "Private task", created_at: "2026-09-09T00:00:00.000Z" });
  const items = await listAiActivity(db.asFirestore(), "owner", { limit: 3, before: "2026-09-10T00:00:00.000Z" });
  assert.deepEqual(items.map((item) => item.title), ["Task 9", "Task 8", "Task 7"]);
});
