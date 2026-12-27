import { NextRequest, NextResponse } from "next/server";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { requireAuth } from "@/lib/firebase/middleware";
import { writeAuditEvent } from "@/lib/audit/writer";

const ROLES = new Set(["owner", "admin", "manager", "member"]);

async function getOwnedOrganization(userId: string) {
  const snapshot = await adminDb
    .collection(COLLECTIONS.ORGANIZATIONS)
    .where("owner_user_id", "==", userId)
    .limit(1)
    .get();
  return snapshot.empty ? null : snapshot.docs[0];
}

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const organization = await getOwnedOrganization(auth.user.uid);
  if (!organization) return NextResponse.json({ members: [] });

  const snapshot = await adminDb
    .collection(COLLECTIONS.ORGANIZATION_MEMBERS)
    .where("org_id", "==", organization.id)
    .limit(100)
    .get();
  return NextResponse.json({
    organization_id: organization.id,
    members: snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
  });
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;
  const organization = await getOwnedOrganization(auth.user.uid);
  if (!organization) {
    return NextResponse.json({ error: "Organization not found." }, { status: 404 });
  }

  const body = await readJsonRecord(request);
  const memberId = typeof body.member_id === "string" ? body.member_id : "";
  const role = typeof body.role === "string" ? body.role : "";
  const permissions = Array.isArray(body.granted_permissions)
    ? body.granted_permissions.filter(
        (value): value is string => typeof value === "string" && value.length <= 100
      ).slice(0, 100)
    : null;
  if (!memberId || !ROLES.has(role) || permissions === null) {
    return NextResponse.json(
      { error: "member_id, role, and granted_permissions are required." },
      { status: 400 }
    );
  }

  const memberRef = adminDb.collection(COLLECTIONS.ORGANIZATION_MEMBERS).doc(memberId);
  const member = await memberRef.get();
  if (!member.exists || member.data()?.org_id !== organization.id) {
    return NextResponse.json({ error: "Member not found." }, { status: 404 });
  }
  if (member.data()?.role === "owner" && role !== "owner") {
    return NextResponse.json({ error: "The organization owner cannot be demoted." }, { status: 409 });
  }

  const updatedAt = new Date().toISOString();
  await memberRef.set(
    { role, granted_permissions: permissions, updated_at: updatedAt },
    { merge: true }
  );
  await writeAuditEvent({
    userId: auth.user.uid,
    category: "organization",
    action: "member_permissions_updated",
    resourceId: memberId,
    metadata: { organizationId: organization.id, role, permissionCount: permissions.length },
    severity: "medium",
  });
  return NextResponse.json({
    member: { id: memberId, ...member.data(), role, granted_permissions: permissions, updated_at: updatedAt },
  });
}
