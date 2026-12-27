import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebase/admin";
import { finishSignIn } from "@/lib/flows/connections";
import { FlowError } from "@/lib/flows/types";
import { createServerLogger } from "@/lib/server-logger";

export const runtime = "nodejs";

const log = createServerLogger("AutomationConnectionOAuth");

/**
 * Where an MCP server's sign-in page sends the person back. The browser
 * carries no Rearvy auth header here; the single-use, unguessable `state`
 * created when the sign-in started identifies the owner's pending connection.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const back = new URL("/automations", request.nextUrl.origin);
  const denied = params.get("error");
  if (denied) {
    back.searchParams.set("connectionError", params.get("error_description") || "The sign-in was cancelled.");
    return NextResponse.redirect(back);
  }
  try {
    const connection = await finishSignIn(adminDb, { state: params.get("state") ?? "", code: params.get("code") ?? "" });
    back.searchParams.set("connected", connection.name);
  } catch (error) {
    if (!(error instanceof FlowError)) log.error("MCP sign-in failed:", error);
    back.searchParams.set("connectionError", error instanceof FlowError ? error.message : "The sign-in could not be completed. Try again.");
  }
  return NextResponse.redirect(back);
}
