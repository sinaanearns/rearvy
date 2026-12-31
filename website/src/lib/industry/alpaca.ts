import { z } from "zod";
import { adminDb } from "../firebase/admin";
import { getConfiguredAppOrigin } from "../utils/url";
import { encrypt, decrypt } from "../utils/encryption";
import { digest } from "../manpower/store";

export function brokerConfig() {
  const client_id = process.env.ALPACA_CLIENT_ID?.trim(),
    client_secret = process.env.ALPACA_CLIENT_SECRET?.trim();
  const origin = getConfiguredAppOrigin("");
  if (
    !client_id ||
    !client_secret ||
    !origin ||
    !process.env.INTEGRATION_ENCRYPTION_KEY?.trim()
  )
    return null;
  return {
    client_id,
    client_secret,
    redirect_uri: new URL("/api/integrations/alpaca/callback", origin).href,
  };
}
export function authorizeUrl(
  client_id: string,
  redirect_uri: string,
  state: string,
) {
  const url = new URL("https://app.alpaca.markets/oauth/authorize");
  // Omitting scope requests only default read access. Never ask for trading.
  url.search = new URLSearchParams({
    client_id,
    redirect_uri,
    state,
    response_type: "code",
    env: "paper",
  }).toString();
  return url.href;
}
const credential = (uid: string) =>
  adminDb.collection("privatePaperBrokers").doc(digest(uid));
export async function getPaperToken(uid: string) {
  const doc = await credential(uid).get();
  if (!doc.exists) return null;
  return decrypt(doc.get("encrypted"), doc.get("iv"));
}
export async function paperSnapshot(
  token: string,
  transport: typeof fetch = fetch,
) {
  async function read(path: "account" | "positions") {
    const response = await transport(
      "https://paper-api.alpaca.markets/v2/" + path,
      {
        method: "GET",
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error("Paper account read failed");
    return response.json();
  }
  const [account, positions] = await Promise.all([
    read("account"),
    read("positions"),
  ]);
  return {
    status: z.object({ status: z.string().min(1) }).parse(account).status,
    positions: z
      .array(
        z.object({
          symbol: z.string(),
          qty: z.string(),
          side: z.enum(["long", "short"]),
        }),
      )
      .parse(positions),
  };
}
export async function linkPaperAccount(uid: string, code: string) {
  const config = brokerConfig();
  if (!config) throw new Error("Missing configuration");
  const res = await fetch("https://api.alpaca.markets/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      ...config,
      grant_type: "authorization_code",
      code,
    }),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error("Authorization unavailable");
  const token = z
    .object({ access_token: z.string().min(1), scope: z.string().optional() })
    .parse(await res.json());
  if (token.scope?.trim()) throw new Error("Unexpected permissions");
  await paperSnapshot(token.access_token);
  await credential(uid).set({
    ...encrypt(token.access_token),
    connectedAt: new Date(),
  });
}
