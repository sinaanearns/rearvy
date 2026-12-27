import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS, type BusinessListingRecord } from "@/lib/firebase/schema";
import { createServerLogger } from "@/lib/server-logger";
import { toKnowledgeBusiness, type KnowledgeBusiness } from "./knowledge-source";

const log = createServerLogger("RearvyKnowledge");

const MAX_PUBLISHED_LISTINGS = 200;

/**
 * The published listings behind `/llms.txt`, `/knowledge`, and the public JSON.
 *
 * Only `published` listings are read — a draft, a submission awaiting review,
 * and a rejected listing are all invisible to the public surface, the same way
 * they are invisible to the Apps catalogue.
 *
 * A Firestore outage degrades to an empty list rather than an error page: the
 * static account of what Rearvy is stays useful on its own, and a 500 here
 * would teach a crawler that the document does not exist.
 */
export async function listPublishedKnowledgeBusinesses(): Promise<KnowledgeBusiness[]> {
  try {
    const snapshot = await adminDb
      .collection(COLLECTIONS.BUSINESS_LISTINGS)
      .where("status", "==", "published")
      .limit(MAX_PUBLISHED_LISTINGS)
      .get();

    return snapshot.docs
      .map((doc) => toKnowledgeBusiness(doc.data() as Omit<BusinessListingRecord, "id">))
      .sort((left, right) => left.name.localeCompare(right.name));
  } catch (error) {
    log.error("Unable to load published listings for the knowledge document:", error);
    return [];
  }
}
