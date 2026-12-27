import type { BusinessListingRecord } from "@/lib/firebase/schema";

/**
 * Who may use a service. A published service is open to everyone. An
 * `unlisted` one, registered but not yet reviewed, is open only to its owner:
 * nobody else has been shown its unreviewed claims.
 */
export async function serviceAudienceAllows(
  record: Pick<BusinessListingRecord, "status" | "owner_user_id">,
  userId: string
): Promise<boolean> {
  if (record.status === "published") return true;
  if (record.status !== "unlisted") return false;
  return record.owner_user_id === userId;
}
