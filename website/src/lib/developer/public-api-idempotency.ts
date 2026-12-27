import "server-only";

import { createHash } from "node:crypto";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";

import {
  resolvePublicApiIdempotencyState,
} from "./public-api-idempotency-state";

export { requirePublicApiIdempotencyKey } from "./public-api-idempotency-state";

const COLLECTION = "rearvy_api_idempotency";
const LEASE_MS = 5 * 60 * 1_000;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1_000;

export type PublicApiIdempotencyClaim = {
  ref: DocumentReference;
  requestHash: string;
};

type BeginResult =
  | { claim: PublicApiIdempotencyClaim; replay: null }
  | { claim: null; replay: { status: number; body: Record<string, unknown> } };

function sha256(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function beginPublicApiIdempotency(
  db: Firestore,
  input: {
    apiKeyId: string;
    operation: string;
    idempotencyKey: string;
    payload: unknown;
  }
): Promise<BeginResult> {
  const requestHash = sha256(JSON.stringify(input.payload) ?? "null");
  const id = sha256(`${input.apiKeyId}:${input.operation}:${input.idempotencyKey}`);
  const ref = db.collection(COLLECTION).doc(id);
  const now = Date.now();
  let result: BeginResult = { claim: { ref, requestHash }, replay: null };

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const data = snapshot.data();
    const decision = resolvePublicApiIdempotencyState(data, requestHash, now);
    if (decision.action === "replay") {
      result = {
        claim: null,
        replay: { status: decision.status, body: decision.body },
      };
      return;
    }

    transaction.set(ref, {
      api_key_id: input.apiKeyId,
      operation: input.operation,
      request_hash: requestHash,
      status: "in_progress",
      lease_expires_at_ms: now + LEASE_MS,
      expires_at_ms: now + RETENTION_MS,
      expires_at: new Date(now + RETENTION_MS),
      created_at: new Date(now).toISOString(),
      updated_at: new Date(now).toISOString(),
    });
  });

  return result;
}

export async function completePublicApiIdempotency(
  claim: PublicApiIdempotencyClaim,
  status: number,
  body: Record<string, unknown>
) {
  const safeBody = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
  await claim.ref.set(
    {
      status: "succeeded",
      response_status: status,
      response_body: safeBody,
      lease_expires_at_ms: null,
      updated_at: new Date().toISOString(),
    },
    { merge: true }
  );
}

export async function failPublicApiIdempotency(claim: PublicApiIdempotencyClaim) {
  await claim.ref.set(
    {
      status: "failed",
      lease_expires_at_ms: null,
      updated_at: new Date().toISOString(),
    },
    { merge: true }
  );
}
