import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { listApiKeys } from "@/lib/developer/api-key-store";
import { createServerLogger } from "@/lib/server-logger";
import {
  hasActivePublisherApiKey,
  isBusinessPublisherProfile,
  isEligibleBusinessRegistration,
  normalizePublisherEmail,
} from "./publisher-access";

const log = createServerLogger("ConnectorPublisherAuth");

export type ConnectorPublisherAccessSource = "profile" | "registration" | "api_key";

export async function requireConnectorPublisher(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth;

  const profile = await adminDb.collection(COLLECTIONS.PROFILES).doc(auth.user.uid).get();
  if (profile.exists && isBusinessPublisherProfile(profile.data())) {
    return {
      ...auth,
      publisher: { accessSource: "profile" as const },
    };
  }

  const email = normalizePublisherEmail(auth.user.email);
  if (email) {
    const registrations = await adminDb
      .collection(COLLECTIONS.BUSINESS_REGISTRATIONS)
      .where("gmail", "==", email)
      .limit(10)
      .get();
    const eligibleRegistration = registrations.docs.find((registration) =>
      isEligibleBusinessRegistration(registration.data())
    );

    if (eligibleRegistration) {
      return {
        ...auth,
        publisher: { accessSource: "registration" as const },
      };
    }
  }

  // Developers who build against the public API are the connector programme's
  // audience: an active Rearvy API key is proof of a developer of record.
  try {
    const keys = await listApiKeys(auth.user.uid);
    if (hasActivePublisherApiKey(keys)) {
      return {
        ...auth,
        publisher: { accessSource: "api_key" as const },
      };
    }
  } catch (error) {
    // A key-store outage must not silently downgrade a legitimate publisher to
    // a 403 without a trace, but it also must not grant access.
    log.error("Unable to check developer API keys for publisher access:", error);
  }

  return {
    user: null,
    error: NextResponse.json(
      {
        error:
          "A Rearvy API key or a registered platform or business account is required to publish a connector.",
      },
      { status: 403 }
    ),
  } as const;
}
