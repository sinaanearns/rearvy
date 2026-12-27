import { NextRequest, NextResponse } from "next/server";

import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { assistantServiceFor, assistantView } from "@/lib/business-accounts/assistant-runtime";
import { AssistantError } from "@/lib/business-accounts/assistants";
import { requireBusinessMember } from "@/lib/business-accounts/guard";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("BusinessAssistantApi");

function memberIds(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 200) : [];
}

/** Everything this assistant has learned. For the people who use it and the owner. */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  const actor = { memberId: session.member.id, role: session.role, businessId: session.businessId };
  try {
    const { id } = await context.params;
    return NextResponse.json(await assistantServiceFor(actor).knowledge(actor, id), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof AssistantError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Reading assistant knowledge failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}

/**
 * One assistant, one action. Body: { action, ... } where action is one of
 * name, reassign, share, unshare, archive, restore, delete, setCaps (owner only),
 * and resolveConflict, removePlaybook, removeMemory (the people who use the
 * assistant, and the owner). Only `name` and the knowledge actions are open to an
 * employee; the rest are owner-only.
 */
export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const auth = await requireBusinessMember(request);
  if (auth.error) return auth.error;
  const { session } = auth;
  const actor = { memberId: session.member.id, role: session.role, businessId: session.businessId };
  const service = assistantServiceFor(actor);

  try {
    const { id } = await context.params;
    const body = await readJsonRecord(request);
    switch (body.action) {
      case "name":
        return NextResponse.json({ assistant: assistantView(await service.name(actor, id, body.name)) });
      case "reassign":
        return NextResponse.json({ assistant: assistantView(await service.reassign(actor, id, memberIds(body.memberIds))) });
      case "share":
        return NextResponse.json({ assistant: assistantView(await service.share(actor, id, String(body.memberId ?? ""))) });
      case "unshare":
        return NextResponse.json({ assistant: assistantView(await service.unshare(actor, id, String(body.memberId ?? ""))) });
      case "archive":
        return NextResponse.json({ assistant: assistantView(await service.archive(actor, id)) });
      case "restore":
        return NextResponse.json({ assistant: assistantView(await service.restore(actor, id, memberIds(body.memberIds))) });
      case "delete":
        await service.delete(actor, id, body.confirm);
        return NextResponse.json({ deleted: true });
      case "setCaps":
        return NextResponse.json({
          assistant: assistantView(
            await service.setCaps(actor, id, { monthlyUsd: body.monthlyUsd ?? null, resources: body.resources }, {
              platformCeilingUsdMonthly: session.business.platformCeilingUsdMonthly,
              caps: session.business.caps,
            })
          ),
        });
      case "resolveConflict":
        return NextResponse.json({
          assistant: assistantView(
            await service.editKnowledge(actor, id, {
              kind: "resolve-conflict",
              conflictId: String(body.conflictId ?? ""),
              keep: body.keep === "new" ? "new" : "current",
            })
          ),
        });
      case "removePlaybook":
        return NextResponse.json({
          assistant: assistantView(await service.editKnowledge(actor, id, { kind: "remove-playbook", playbookId: String(body.playbookId ?? "") })),
        });
      case "removeMemory":
        return NextResponse.json({
          assistant: assistantView(await service.editKnowledge(actor, id, { kind: "remove-memory", noteId: String(body.noteId ?? "") })),
        });
      case "setRole":
        return NextResponse.json({
          assistant: assistantView(await service.setRole(actor, id, { template: body.template, title: body.title, description: body.description })),
        });
      case "addStyleSample":
        return NextResponse.json({ assistant: assistantView(await service.addStyleSample(actor, id, body.text)) });
      default:
        return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    }
  } catch (error) {
    if (isRequestBodyError(error)) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof AssistantError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error("Assistant action failed:", error);
    return NextResponse.json({ error: "Unable to complete the request." }, { status: 500 });
  }
}
