import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/firebase/middleware";
import { maxInputBytes } from "@/lib/motion/export-plan";
import {
  renderer,
  queueExport,
  listExports,
  changeExport,
  downloadExport,
  ExportError,
} from "@/lib/motion/export-store";
export const runtime = "nodejs";
const json = (value: object, status = 200) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
async function handle(req: NextRequest) {
  const { user, error } = await requireAuth(req);
  if (error) return error;
  const uid = user.uid;
  const params = req.nextUrl.searchParams;
  const id = params.get("id") ?? "";
  const missing = () =>
    json({ error: "Export unavailable. Refresh your exports." }, 404);
  try {
    if (req.method === "GET") {
      if (id) return (await downloadExport(uid, id)) ?? missing();
      return json({ available: !!renderer(), jobs: await listExports(uid) });
    }
    if (req.method === "DELETE") {
      if (!(await changeExport(uid, id, params.get("cancel") === "1")))
        return missing();
      return json({ ok: true });
    }
    const browser = renderer();
    if (!browser)
      return json({ error: "Background rendering unavailable." }, 503);
    const size = Number(req.headers.get("content-length"));
    if (!(size > 0 && size <= maxInputBytes + 512 * 1024))
      return json({ error: "Export inputs must fit within 160 MB." }, 413);
    const form = await req.formData().catch(() => null);
    if (!form) return json({ error: "Invalid export upload." }, 400);
    return json(await queueExport(uid, form, browser), 202);
  } catch (e) {
    if (e instanceof ExportError) return json({ error: e.message }, 400);
    if (e instanceof SyntaxError)
      return json({ error: "Invalid export data." }, 400);
    return json(
      { error: "Could not access video exports. Check storage and try again." },
      500,
    );
  }
}
export { handle as GET, handle as POST, handle as DELETE };
