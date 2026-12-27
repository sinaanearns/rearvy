import type { Firestore } from "firebase-admin/firestore";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { listCoworkers } from "@/lib/work/coworkers/coworker-store";
import { listOwnerQuestions } from "@/lib/work/owner-questions/owner-question-store";
import { listWorkMissions } from "@/lib/work/mission-store";
import { summarizeStatus, type BusinessStatus } from "./business-status";

const DAY_MS = 24 * 60 * 60 * 1000;
const ORDER_WINDOW_DAYS = 60;
const MAX_ORDERS = 5_000;

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const num = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** Reads the owner's team, missions, customers and connections and summarises them. Read-only. */
export async function loadBusinessStatus(db: Firestore, userId: string, now = new Date()): Promise<BusinessStatus> {
  const since = new Date(now.getTime() - ORDER_WINDOW_DAYS * DAY_MS).toISOString();
  const [profile, integrations, coworkers, missions, questions, orders] = await Promise.all([
    db.collection(COLLECTIONS.PROFILES).doc(userId).get(),
    db.collection(COLLECTIONS.INTEGRATIONS).where("user_id", "==", userId).get(),
    listCoworkers(db, userId, { tenantId: userId }),
    listWorkMissions(db, userId, 100),
    listOwnerQuestions(db, userId, { status: "open", limit: 100 }),
    db.collection(COLLECTIONS.ORDERS).where("user_id", "==", userId).where("placed_at", ">=", since).limit(MAX_ORDERS).get(),
  ]);
  const profileData = (profile.data() ?? {}) as Record<string, unknown>;
  return summarizeStatus({
    profile: { name: str(profileData.business_name), type: str(profileData.business_type) },
    integrations: integrations.docs.flatMap((doc) => {
      const data = doc.data() as Record<string, unknown>;
      return str(data.provider) ? [{ provider: str(data.provider), status: str(data.status) || "unknown" }] : [];
    }),
    workers: coworkers.map((worker) => ({
      id: worker.id,
      name: worker.name,
      title: worker.title,
      retired: Boolean(worker.retired_at),
      hidden: Boolean(worker.hidden_at),
    })),
    missions: missions.map((mission) => ({
      coworkerId: mission.coworker_id,
      title: mission.title,
      status: mission.status,
      updatedAt: mission.updated_at instanceof Date ? mission.updated_at.toISOString() : String(mission.updated_at),
    })),
    openQuestions: questions.length,
    orders: orders.docs.map((doc) => {
      const data = doc.data() as Record<string, unknown>;
      return {
        placedAt: str(data.placed_at),
        total: num(data.total_price),
        customerKey: str(data.customer_email).toLowerCase() || str(data.customer_name) || null,
      };
    }),
    now,
  });
}
