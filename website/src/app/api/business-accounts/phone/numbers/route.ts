import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { NumbersError } from "@/lib/phone/numbers";
import { PhoneNotConfiguredError, phoneServicesFor } from "@/lib/phone/runtime";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("PhoneNumbersApi");

function failure(error: unknown) {
  if (error instanceof PhoneNotConfiguredError) return NextResponse.json({ error: error.message }, { status: 503 });
  if (isRequestBodyError(error) || error instanceof BusinessIdentityError) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  if (error instanceof NumbersError) return NextResponse.json({ error: error.message }, { status: error.status });
  log.error("Phone numbers request failed:", error);
  return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
}

/** Numbers this business owns. Owner only. */
export async function GET(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const { numbers } = phoneServicesFor(auth.session.member.id);
    const owned = await numbers.list(auth.session.businessId);
    return NextResponse.json(
      { numbers: owned, enabledCountries: auth.session.business.phoneCountries ?? [] },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    return failure(error);
  }
}

/** Rents a number. Body: { number, assistantId?, complianceApplicationId? }. Owner only. */
export async function POST(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const { business } = auth.session;
    const { numbers } = phoneServicesFor(auth.session.member.id);
    const record = await numbers.rent({
      business: {
        id: business.id,
        platformCeilingUsdMonthly: business.platformCeilingUsdMonthly,
        caps: business.caps,
        phoneCountries: business.phoneCountries,
      },
      number: body.number,
      assistantId: typeof body.assistantId === "string" ? body.assistantId : null,
      complianceApplicationId: typeof body.complianceApplicationId === "string" ? body.complianceApplicationId : null,
    });
    return NextResponse.json({ number: record }, { status: 201 });
  } catch (error) {
    return failure(error);
  }
}

/** Releases a number back to the carrier. Body: { number }. Owner only. */
export async function DELETE(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const { numbers } = phoneServicesFor(auth.session.member.id);
    await numbers.release({ businessId: auth.session.businessId, number: body.number });
    return NextResponse.json({ released: true });
  } catch (error) {
    return failure(error);
  }
}

/** Assigns a number to an assistant, or frees it. Body: { number, assistantId | null }. Owner only. */
export async function PATCH(request: NextRequest) {
  const auth = await requireBusinessMember(request, { role: "owner" });
  if (auth.error) return auth.error;
  try {
    const body = await readJsonRecord(request);
    const { numbers } = phoneServicesFor(auth.session.member.id);
    const record = await numbers.assign({
      businessId: auth.session.businessId,
      number: body.number,
      assistantId: typeof body.assistantId === "string" ? body.assistantId : null,
    });
    return NextResponse.json({ number: record });
  } catch (error) {
    return failure(error);
  }
}
