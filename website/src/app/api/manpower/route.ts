import { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireAuth } from "@/lib/firebase/middleware";
import { actor } from "@/lib/manpower/store";
import { need, StaffingError } from "@/lib/manpower/domain";
import { requestSchema, staffing, upload } from "@/lib/manpower/service";
import { maxFile } from "@/lib/manpower/files";

export const runtime = "nodejs";
export const maxDuration = 300;
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (auth.error) return auth.error;
  try {
    const size = Number(req.headers.get("content-length"));
    const form = req.headers
      .get("content-type")
      ?.startsWith("multipart/form-data");
    need(
      size > 0 && size <= (form ? maxFile + 65000 : 100000),
      "Provide a smaller staffing request.",
    );
    const who = await actor(auth.user);
    if (form) {
      const data = await req.formData();
      const file = data.get("file"),
        prompt = data.get("prompt");
      need(
        file instanceof File &&
          typeof prompt === "string" &&
          prompt.length <= 12000,
        "Attach a file and request.",
      );
      return Response.json(
        await upload(who, file, prompt, data.get("batch")?.toString()),
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
    const result = await staffing(who, requestSchema.parse(await req.json()));
    result.headers.set("Cache-Control", "private, no-store");
    return result;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === 8) {
      return Response.json(
        { error: "Staffing storage quota exhausted. Check your last result before retrying later." },
        { status: 429, headers: { "Cache-Control": "no-store", "Retry-After": "900" } },
      );
    }
    const invalid = error instanceof ZodError || error instanceof SyntaxError;
    const known = error instanceof StaffingError;
    if (!invalid && !known)
      console.warn(
        "staffing.request.failed",
        error instanceof Error ? error.name : "unknown",
      );
    return Response.json(
      {
        error: known
          ? error.message
          : invalid
            ? "Invalid staffing fields. Check names, IDs, dates and rates."
            : "Staffing service unavailable. Check recent results before retrying.",
      },
      {
        status: known || invalid ? 400 : 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
