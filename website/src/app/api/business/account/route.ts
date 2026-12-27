import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import {
  addBusinessToAccount,
  BusinessAccountError,
  readBusinessAccount,
} from "@/lib/business/business-account";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("BusinessAccountApi");
const PRIVATE = { "Cache-Control": "private, no-store" };

/** Whether the signed-in account is set up as a business. */
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    return NextResponse.json(await readBusinessAccount(adminDb, auth.user.uid), { headers: PRIVATE });
  } catch (error) {
    log.error("Failed to read the business account:", error);
    return NextResponse.json({ error: "Could not read your account." }, { status: 500, headers: PRIVATE });
  }
}

/** Adds a business to the signed-in account. There is no separate business sign-up. */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const account = await addBusinessToAccount(adminDb, auth.user.uid, {
      businessName: body.businessName,
      email: auth.user.email ?? null,
    });
    return NextResponse.json(account, { headers: PRIVATE });
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400, headers: PRIVATE });
    }
    if (error instanceof BusinessAccountError) {
      return NextResponse.json({ error: error.message }, { status: error.status, headers: PRIVATE });
    }
    log.error("Failed to add a business to the account:", error);
    return NextResponse.json({ error: "Could not set up your business." }, { status: 500, headers: PRIVATE });
  }
}
