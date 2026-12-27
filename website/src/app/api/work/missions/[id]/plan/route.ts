import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { requireAuth } from "@/lib/firebase/middleware";
import { createServerLogger } from "@/lib/server-logger";
import { agentLimitResponse } from "@/lib/work/agent/agent-http";
import { getWorkMission } from "@/lib/work/mission-store";
import {
  createMissionPlanProposal,
  getCurrentMissionPlan,
  reviewMissionPlan,
} from "@/lib/work/mission-plan-store";
import { WorkMissionValidationError } from "@/lib/work/missions";

export const runtime = "nodejs";

const log = createServerLogger("WorkMissionPlanApi");

const generateRequestSchema = z
  .object({
    action: z.literal("generate"),
    expectedVersion: z.number().int().min(1),
  })
  .strict();

const reviewRequestSchema = z
  .object({
    action: z.enum(["approve", "reject"]),
    planId: z.string().trim().min(1).max(240),
    expectedVersion: z.number().int().min(1),
  })
  .strict();

function parseRequest<T>(schema: z.ZodType<T>, input: unknown) {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  throw new WorkMissionValidationError(
    `${issue?.path.join(".") || "request"}: ${issue?.message || "Invalid plan request."}`
  );
}

function errorResponse(error: unknown, operation: string) {
  const limited = agentLimitResponse(error);
  if (limited) return limited;
  if (error instanceof WorkMissionValidationError) {
    const conflict = /already|version conflict|stale|no longer|changed/i.test(
      error.message
    );
    return NextResponse.json(
      { error: error.message },
      { status: conflict ? 409 : 422 }
    );
  }
  log.error(`Mission plan ${operation} failed:`, error);
  return NextResponse.json(
    {
      error:
        operation === "generation"
          ? "Mission planning is unavailable right now. Try again shortly."
          : "Failed to update the mission plan.",
    },
    { status: operation === "generation" ? 503 : 500 }
  );
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const mission = await getWorkMission(adminDb, auth.user.uid, id);
    if (!mission) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    const plan = await getCurrentMissionPlan(
      adminDb,
      auth.user.uid,
      mission.id,
      mission.version
    );
    return NextResponse.json(
      { mission, plan },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (error) {
    return errorResponse(error, "load");
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    const input = parseRequest(generateRequestSchema, body);
    const result = await createMissionPlanProposal(
      adminDb,
      auth.user.uid,
      id,
      {
        expectedVersion: input.expectedVersion,
        isDesktopApp:
          request.headers.get("x-rearvy-desktop") === "1" ||
          (request.headers.get("user-agent") || "")
            .toLowerCase()
            .includes("electron"),
      }
    );
    if (!result) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    return NextResponse.json(result, {
      status: 201,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error, "generation");
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  try {
    const [{ id }, body] = await Promise.all([params, readJsonRecord(request)]);
    const input = parseRequest(reviewRequestSchema, body);
    const result = await reviewMissionPlan(adminDb, auth.user.uid, id, input);
    if (!result) {
      return NextResponse.json({ error: "Mission not found." }, { status: 404 });
    }
    return NextResponse.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error, "review");
  }
}
