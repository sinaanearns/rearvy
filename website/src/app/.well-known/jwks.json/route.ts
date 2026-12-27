import { failure, json } from "@/lib/partner-apps/http";
import { loadSigningKeys, publicJwkSet } from "@/lib/partner-apps/signing";

export const runtime = "nodejs";

export async function GET() {
  try { return json(publicJwkSet(await loadSigningKeys())); }
  catch (error) { return failure(error); }
}
