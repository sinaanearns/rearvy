import { NextResponse, type NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { writeAuditEvent } from "@/lib/audit/writer";
import { createServerLogger } from "@/lib/server-logger";
import { revokeServiceDelegation } from "@/lib/services-api/hosted-calls-deps";

export const runtime = "nodejs";

const log = createServerLogger("ServiceDelegationApi");

/** Removes one app's permission to use one service; its next call asks again. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ delegationId: string }> }) {
  try {
    const { user, error } = await requireAuth(request);
    if (error) return error;
    const { delegationId } = await params;
    if (!(await revokeServiceDelegation(user.uid, delegationId))) {
      return NextResponse.json({ error: "That permission was not found." }, { status: 404 });
    }
    await writeAuditEvent({
      userId: user.uid,
      category: "connector",
      action: "service_delegation_revoked",
      resourceId: delegationId,
      metadata: {},
      severity: "low",
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    log.error("Unable to revoke a service delegation:", error);
    return NextResponse.json({ error: "Unable to remove this permission." }, { status: 500 });
  }
}
