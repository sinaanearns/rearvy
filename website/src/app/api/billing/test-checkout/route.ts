import type { NextRequest } from "next/server";
import { startTestCheckout } from "@/lib/billing/test-checkout";
import { requireAuth } from "@/lib/firebase/middleware";

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  return startTestCheckout(auth.user.uid, request.headers.get("Idempotency-Key") ?? "");
}
