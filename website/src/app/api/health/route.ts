import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      status: "ok",
      app: "rearvy",
      timestamp: new Date().toISOString(),
    },
    {
      headers: {
        "X-Rearvy-Web": "1",
        "Cache-Control": "no-store, max-age=0",
      },
    }
  );
}
