import { authHosts, serviceForSlug, slug, type Service } from "./chat-services.ts";
import { normalizeShopifyDomain } from "./shopify/domain.ts";

export const googleScopes = {
  gmail: "gmail.readonly",
  google_calendar: "calendar.freebusy",
  google_drive: "drive.readonly",
  youtube: "youtube.readonly",
  google_analytics: "analytics.readonly",
} as const;
export type GoogleService = keyof typeof googleScopes;
export type Partner = Exclude<Service, GoogleService>;
export const isGoogle = (id: Service): id is GoogleService => Object.hasOwn(googleScopes, id);
export const googleScope = (id: GoogleService) => "https://www.googleapis.com/auth/" + googleScopes[id];
export const googleReturn = "https://www.rearvy.com/api/integrations/google-analytics/callback";
const edge = "https://rearvy-chat.sinaan030.workers.dev";
export function routeService(path: string, action: "connect" | "callback") {
  const parts = path.split("/");
  if (
    parts.length === 5 &&
    parts[0] === "" &&
    parts[1] === "api" &&
    parts[2] === "integrations" &&
    parts[4] === action
  )
    return serviceForSlug(parts[3]);
}
export type Config = Partial<
  Record<
    | `${string}_CLIENT_ID`
    | `${string}_CLIENT_SECRET`
    | "SHOPIFY_API_KEY"
    | "SHOPIFY_API_SECRET"
    | "META_APP_ID"
    | "META_APP_SECRET"
    | "MICROSOFT_TENANT_ID"
    | "RAZORPAY_MODE",
    string
  >
>;
type Definition = [string, string, string, string];
const definitions: Record<Partner, Definition> = {
  github: ["GITHUB", "/login/oauth/authorize", "https://github.com/login/oauth/access_token", "read:user"],
  linkedin: [
    "LINKEDIN",
    "/oauth/v2/authorization",
    "https://www.linkedin.com/oauth/v2/accessToken",
    "openid profile email",
  ],
  excel: [
    "MICROSOFT",
    "/TENANT/oauth2/v2.0/authorize",
    "https://login.microsoftonline.com/TENANT/oauth2/v2.0/token",
    "offline_access User.Read Files.Read",
  ],
  facebook: [
    "META",
    "/v23.0/dialog/oauth",
    "https://graph.facebook.com/v23.0/oauth/access_token",
    "public_profile,pages_show_list,pages_read_engagement",
  ],
  instagram: [
    "META",
    "/v23.0/dialog/oauth",
    "https://graph.facebook.com/v23.0/oauth/access_token",
    "instagram_basic,pages_show_list,pages_read_engagement",
  ],
  slack: ["SLACK", "/oauth/v2/authorize", "https://slack.com/api/oauth.v2.access", "channels:read,team:read"],
  notion: ["NOTION", "/v1/oauth/authorize", "https://api.notion.com/v1/oauth/token", ""],
  stripe: ["STRIPE", "/oauth/authorize", "https://connect.stripe.com/oauth/token", "read_only"],
  razorpay: ["RAZORPAY", "/authorize", "https://auth.razorpay.com/token", "read_only"],
  shopify: ["SHOPIFY", "/admin/oauth/authorize", "/admin/oauth/access_token", "read_products"],
};
export function partnerConfig(id: Partner, env: Config, shop?: string) {
  const [prefix, path, token, scope] = definitions[id];
  const client =
    prefix === "META" ? env.META_APP_ID : id === "shopify" ? env.SHOPIFY_API_KEY : env[`${prefix}_CLIENT_ID`];
  const secret =
    prefix === "META"
      ? env.META_APP_SECRET
      : id === "shopify"
        ? env.SHOPIFY_API_SECRET
        : env[`${prefix}_CLIENT_SECRET`];
  if (!client || !secret) return;
  const tenant = env.MICROSOFT_TENANT_ID || "common";
  if (id === "excel" && !/^[\w.-]+$/.test(tenant)) return;
  const host = id === "shopify" ? normalizeShopifyDomain(shop || "") : authHosts[id];
  if (!host) return;
  const base = "https://" + host;
  return {
    client,
    secret,
    scope,
    authorize: base + path.replace("TENANT", tenant),
    endpoint: id === "shopify" ? base + token : token.replace("TENANT", tenant),
    redirect: edge + "/api/integrations/" + slug(id) + "/callback",
  };
}
type Client = NonNullable<ReturnType<typeof partnerConfig>>;
export function authorization(id: Partner, c: Client, state: string, challenge: string) {
  const params = new URLSearchParams({ client_id: c.client, redirect_uri: c.redirect, state });
  if (id !== "shopify") params.set("response_type", "code");
  if (c.scope) params.set(id === "razorpay" ? "scope[]" : "scope", c.scope);
  if (id === "notion") params.set("owner", "user");
  if (id === "excel" || id === "github") {
    params.set("code_challenge", challenge);
    params.set("code_challenge_method", "S256");
  }
  return c.authorize + "?" + params;
}

export async function validShopReturn(raw: string, shop: string, secret: string) {
  const params = new URLSearchParams(raw);
  const mac = params.get("hmac") || "";
  const timestamp = Number(params.get("timestamp"));
  if (
    !/^[a-f0-9]{64}$/i.test(mac) ||
    params.get("shop") !== shop ||
    !Number.isFinite(timestamp) ||
    Math.abs(Date.now() / 1000 - timestamp) > 300 ||
    new Set(params.keys()).size !== [...params.keys()].length
  )
    return false;
  params.delete("hmac");
  params.delete("signature");
  params.sort();
  const message = [...params].map(([k, v]) => k + "=" + v).join("&");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    Uint8Array.from(mac.match(/../g)!, (v) => parseInt(v, 16)),
    enc.encode(message),
  );
}

export type Grant = { access: string; refresh?: string; expires?: number; shop?: string; label: string };
export async function redeem(
  id: Partner,
  env: Config,
  c: Client,
  code: string,
  verifier: string,
  shop?: string,
  previous?: Grant,
): Promise<Grant> {
  const body: Record<string, string> = { client_id: c.client, client_secret: c.secret };
  const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "Rearvy" };
  if (previous?.refresh)
    Object.assign(body, { grant_type: "refresh_token", refresh_token: previous.refresh });
  else {
    body.code = code;
    if (id !== "shopify") Object.assign(body, { redirect_uri: c.redirect, grant_type: "authorization_code" });
    if (id === "excel" || id === "github") body.code_verifier = verifier;
  }
  if (id === "notion") {
    delete body.client_id;
    delete body.client_secret;
    headers.Authorization = "Basic " + btoa(c.client + ":" + c.secret);
  }
  if (id === "razorpay") body.mode = env.RAZORPAY_MODE === "live" ? "live" : "test";
  const asJson = id === "notion" || id === "razorpay" || id === "shopify";
  if (asJson) headers["Content-Type"] = "application/json";
  const res = await fetch(c.endpoint, {
    method: "POST",
    headers,
    body: asJson ? JSON.stringify(body) : new URLSearchParams(body),
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error("Token exchange failed");
  const value = (await res.json()) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    ok?: boolean;
    error?: unknown;
    team?: { name?: string };
    workspace_name?: string;
    stripe_user_id?: string;
    razorpay_account_id?: string;
  };
  if (id === "razorpay" && !value.razorpay_account_id && !previous?.label) throw Error("Missing merchant ID");
  if (value.ok === false || value.error || typeof value.access_token !== "string" || !value.access_token)
    throw Error("Missing account access");
  return {
    access: value.access_token,
    refresh: value.refresh_token || previous?.refresh,
    expires: value.expires_in ? Date.now() + Number(value.expires_in) * 1000 : undefined,
    shop,
    label:
      shop ||
      value.team?.name ||
      value.workspace_name ||
      value.stripe_user_id ||
      value.razorpay_account_id ||
      previous?.label ||
      id,
  };
}
