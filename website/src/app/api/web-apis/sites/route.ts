import { NextRequest, NextResponse } from "next/server";

import { WebApiError } from "@/lib/api-anything/spec";
import { deleteWebApiSite, learnedSpecOf, listWebApiSiteRecords } from "@/lib/api-anything/store";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";

/**
 * The owner's own website APIs: sites their agents taught and sites they
 * signed in to. Never returns a cookie or a request template.
 */

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const records = await listWebApiSiteRecords(adminDb, auth.user.uid);
  const sites = records
    .filter((record) => record.spec_json || record.logged_in)
    .map((record) => {
      const spec = learnedSpecOf(record);
      return {
        site: record.site,
        name: spec?.displayName ?? record.site,
        baseUrl: spec?.baseUrl ?? null,
        learned: Boolean(spec),
        operations: spec ? spec.operations.filter((operation) => operation.readOnly !== false).length : null,
        signedIn: record.logged_in,
        updatedAt: record.updated_at,
      };
    })
    .sort((a, b) => a.site.localeCompare(b.site));
  return NextResponse.json({ sites }, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const site = new URL(request.url).searchParams.get("site") ?? "";
  try {
    const removed = await deleteWebApiSite(adminDb, auth.user.uid, site);
    if (!removed) return NextResponse.json({ error: "That site is not saved." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof WebApiError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
}
