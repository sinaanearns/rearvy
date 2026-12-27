import { NextRequest, NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase/admin";
import { getUserFromRequest } from "@/lib/firebase/server";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("DashboardTemplatesApi");

type TemplateRecord = {
  id: string;
  name?: unknown;
  [key: string]: unknown;
};

export async function GET(request: NextRequest) {
  try {
    const { data, error } = await getUserFromRequest(request);
    if (error || !data.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const templatesSnapshot = await adminDb
      .collection("project_templates")
      .where("is_active", "==", true)
      .get();

    const templates = templatesSnapshot.docs
      .map((doc): TemplateRecord => ({
        id: doc.id,
        ...doc.data(),
      }))
      .sort((a, b) => String(a.name ?? "").localeCompare(String(b.name ?? "")));

    return NextResponse.json({ templates });
  } catch (error) {
    log.error("Error fetching templates:", error);
    return NextResponse.json(
      { error: "Failed to fetch templates" },
      { status: 500 }
    );
  }
}
