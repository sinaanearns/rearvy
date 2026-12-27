import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { BusinessIdentityError } from "@/lib/business-accounts/ids";
import { PLATFORM_ADMIN_ACTOR, businessAccountsFor } from "@/lib/business-accounts/runtime";
import { BusinessAccountsError } from "@/lib/business-accounts/service";
import { COUNTRY_RULES } from "@/lib/phone/compliance";
import { createServerLogger } from "@/lib/server-logger";
import { isAdminRequestAuthorized } from "@/lib/security/admin-auth";

const log = createServerLogger("AdminPhoneCountriesApi");

/** The countries that have built-in rules, so the admin console can offer them. */
export function GET(request: NextRequest) {
  if (!isAdminRequestAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json({
    supported: Object.entries(COUNTRY_RULES).map(([code, rules]) => ({ code, name: rules.name, notes: rules.notes })),
  });
}

/**
 * Platform admin: sets the countries this business may place calls in. Body:
 * { countries: ["IN"] }. Enabling a country records that you reviewed its rules
 * for this business; nothing is enabled by default.
 */
export async function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!isAdminRequestAuthorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const { id } = await context.params;
    const body = await readJsonRecord(request);
    const accounts = businessAccountsFor(PLATFORM_ADMIN_ACTOR);
    const countries = await accounts.setPhoneCountries(id, body.countries);
    // Optional: also record whether the US messaging campaign (10DLC) is registered.
    const smsCampaignRegistered =
      body.smsCampaignRegistered === undefined ? undefined : await accounts.setSmsCampaignRegistered(id, body.smsCampaignRegistered);
    return NextResponse.json({ countries, smsCampaignRegistered });
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessIdentityError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof BusinessAccountsError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Setting phone countries failed:", error);
    return NextResponse.json({ error: "Unable to save the countries." }, { status: 500 });
  }
}
