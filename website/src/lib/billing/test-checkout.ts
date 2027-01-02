import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";

const session = z.object({
  id: z.string().startsWith("cs_test_"),
  livemode: z.literal(false),
  mode: z.literal("subscription"),
  url: z.url(),
});

/** No entitlement writes. Only the designated tester can start a sandbox session. */
export async function startTestCheckout(
  uid: string,
  attempt: string,
  env: Record<string, string | undefined> = process.env,
  send: typeof fetch = fetch,
): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store" };
  const failure = (status: number, error: string) => Response.json({ error }, { status, headers });
  const key = env.REARVY_STRIPE_TEST_KEY;
  const price = env.REARVY_STRIPE_TEST_PRICE;
  if (!uid || uid !== env.REARVY_BILLING_TEST_UID ||
      !key || !/^sk_test_[a-zA-Z0-9]+$/.test(key) ||
      !price || !/^price_[a-zA-Z0-9]+$/.test(price)) {
    return failure(404, "Test checkout unavailable.");
  }
  if (!z.uuid().safeParse(attempt).success) {
    return failure(400, "Provide a UUID in Idempotency-Key.");
  }
  const reference = createHash("sha256").update(uid).digest("hex");
  try {
    const result = await send("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + key,
        "Idempotency-Key": reference + ":" + attempt,
      },
      body: new URLSearchParams({
        mode: "subscription",
        "line_items[0][price]": price,
        "line_items[0][quantity]": "1",
        client_reference_id: reference,
        success_url: "https://www.rearvy.com/chat/new",
        cancel_url: "https://www.rearvy.com/chat/new",
      }),
    });
    if (result.ok) {
      const checkout = session.parse(await result.json());
      const url = new URL(checkout.url);
      if (url.origin === "https://checkout.stripe.com" && !url.username && !url.password &&
          url.pathname === "/c/pay/" + checkout.id) {
        return Response.json({ url: checkout.url }, { headers });
      }
    }
  } catch {
    // Never return provider payloads or checkout credentials.
  }
  return failure(502, "Could not create a Stripe test checkout.");
}
