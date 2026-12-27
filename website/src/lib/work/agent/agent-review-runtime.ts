import "server-only";

import type { Firestore } from "firebase-admin/firestore";

import { createAssistantAlertRecord } from "@/lib/assistant-alerts-store";
import { loadDismissals, isSuppressed as dismissalSuppresses } from "@/lib/assistant-island/dismissals";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { loadGmailConnectionForUser } from "@/lib/integrations/gmail/server";
import { listCalendarEvents } from "@/lib/integrations/google-calendar/client";
import { queryWithIndexFallback } from "@/lib/rearvy-connectors/data-source-memory";
import type { CalendarItem, MailItem, ReviewCandidate } from "./agent-review";
import { parseReviewState, runAgentReviews, type ReviewDeps, type ReviewSources, type ReviewStore } from "./agent-review-runner";

const MAIL_LOOKBACK_MS = 3 * 24 * 3_600_000;
const SUGGESTION_SOURCE = "agent-review";

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && "toDate" in value && typeof (value as { toDate: unknown }).toDate === "function") {
    return (value as { toDate(): Date }).toDate();
  }
  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

export function createReviewStore(db: Firestore): ReviewStore {
  const agents = db.collection(COLLECTIONS.WORK_AGENTS);
  return {
    async listEnabled(limit) {
      const snapshot = await agents.where("reviews.enabled", "==", true).limit(limit).get();
      return snapshot.docs.map((doc) => ({ userId: doc.id, state: parseReviewState(doc.data().reviews) }));
    },
    async save(userId, state) {
      await agents.doc(userId).update({
        "reviews.last_review_at": state.lastReviewAt,
        "reviews.day": state.day,
        "reviews.count_today": state.countToday,
      });
    },
  };
}

export function createReviewSources(db: Firestore): ReviewSources {
  return {
    async mail(userId, now) {
      const since = new Date(now.getTime() - MAIL_LOOKBACK_MS);
      const messages = db.collection(COLLECTIONS.GMAIL_MESSAGES);
      const docs = await queryWithIndexFallback(
        async () => (await messages.where("user_id", "==", userId).where("received_at", ">=", since).orderBy("received_at", "desc").limit(150).get()).docs,
        // Without the index, read a bounded recent slice and filter here.
        async () => (await messages.where("user_id", "==", userId).limit(300).get()).docs
      );
      const items: MailItem[] = [];
      for (const doc of docs) {
        const data = doc.data();
        const receivedAt = toDate(data.received_at);
        if (!receivedAt || receivedAt < since || typeof data.thread_id !== "string") continue;
        items.push({
          threadId: data.thread_id,
          from: typeof data.from === "string" ? data.from : "",
          subject: typeof data.subject === "string" ? data.subject : "",
          snippet: typeof data.snippet === "string" ? data.snippet : typeof data.body_text === "string" ? data.body_text.slice(0, 200) : "",
          receivedAt,
        });
      }
      if (items.length === 0) return { items, ownerAddresses: [] };
      const connection = await loadGmailConnectionForUser(db, userId).catch(() => null);
      const account = connection && connection.ok ? connection.accountName : "";
      return { items, ownerAddresses: account.includes("@") ? [account] : [] };
    },

    async calendar(userId, now) {
      let payload: Record<string, unknown>;
      try {
        payload = (await listCalendarEvents({
          userId,
          timeMin: now.toISOString(),
          timeMax: new Date(now.getTime() + 24 * 3_600_000).toISOString(),
          maxResults: 25,
          requireCalendarIntegration: true,
        })) as Record<string, unknown>;
      } catch (error) {
        // No calendar connected is normal, not a failure.
        if (error instanceof Error && /not connected/i.test(error.message)) return [];
        throw error;
      }
      const events = Array.isArray(payload.items) ? payload.items : [];
      return events.flatMap((raw): CalendarItem[] => {
        const event = raw as Record<string, unknown>;
        const start = event.start as Record<string, unknown> | undefined;
        const startAt = toDate(start?.dateTime ?? start?.date);
        if (!startAt || typeof event.id !== "string") return [];
        const attendees = Array.isArray(event.attendees) ? (event.attendees as Array<Record<string, unknown>>) : [];
        return [
          {
            id: event.id,
            title: typeof event.summary === "string" ? event.summary : "",
            start: startAt,
            allDay: Boolean(start?.date && !start?.dateTime),
            description: typeof event.description === "string" ? event.description : "",
            attendeeCount: attendees.length,
            link: typeof event.htmlLink === "string" ? event.htmlLink : null,
            declined: attendees.some((attendee) => attendee.self === true && attendee.responseStatus === "declined"),
          },
        ];
      });
    },
  };
}

/** The suggestion, in the shape the assistant island already shows with Review, Start and Dismiss. */
export function candidateToAlert(candidate: ReviewCandidate) {
  return {
    title: candidate.title,
    summary: candidate.why,
    messageText: `${candidate.title}. ${candidate.why}`,
    severity: "info" as const,
    source: SUGGESTION_SOURCE,
    evidence: candidate.evidence,
    suggestion: {
      key: candidate.key,
      fingerprint: candidate.fingerprint,
      why: candidate.why,
      observed: candidate.observed,
      hypotheses: [],
      checked: candidate.checked,
      nextStep: candidate.nextStep,
    },
    // The same thing is never suggested twice for the same evidence.
    idempotencyKey: `${candidate.key}:${candidate.fingerprint}`,
  };
}

export function createReviewDeps(db: Firestore): ReviewDeps {
  return {
    store: createReviewStore(db),
    sources: createReviewSources(db),
    async isSuppressed(userId, candidate, now) {
      const records = await loadDismissals(db, userId, [candidate.key]);
      return dismissalSuppresses(records.get(candidate.key), candidate.fingerprint, now.getTime());
    },
    async notify(userId, candidate) {
      const created = await createAssistantAlertRecord({ db, userId, ...candidateToAlert(candidate) });
      return created !== null;
    },
    now: () => new Date(),
  };
}

export function runAgentReviewPass(db: Firestore, limit = 50) {
  return runAgentReviews(createReviewDeps(db), { limit });
}
