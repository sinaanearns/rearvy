import { verifyPlivoSignature } from "./plivo-signature";

type RequestLike = {
  headers: Pick<Headers, "get">;
  nextUrl: { origin: string; pathname: string; search: string };
};

/**
 * The URL Plivo was given for a webhook, rebuilt from the configured public
 * origin so a proxy or rewrite cannot change what the signature covers. Set
 * NEXT_PUBLIC_APP_URL to the public origin and give Plivo exactly that.
 */
export function publicWebhookUrl(request: RequestLike, env: Record<string, string | undefined> = process.env): string {
  return webhookUrlFor(request, request.nextUrl.pathname, request.nextUrl.search, env);
}

/** A webhook URL on this app (for example the next step of a call), under the public origin. */
export function webhookUrlFor(
  request: Pick<RequestLike, "nextUrl">,
  pathname: string,
  search = "",
  env: Record<string, string | undefined> = process.env
): string {
  const origin = (env.NEXT_PUBLIC_APP_URL || request.nextUrl.origin).replace(/\/$/, "");
  return `${origin}${pathname}${search}`;
}

/** Reads a Plivo form-encoded webhook body into parameters. */
export function parseWebhookBody(body: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(body));
}

/** True only for a request that carries a valid Plivo V3 signature. Anything else must be refused. */
export function isGenuinePlivoRequest(
  request: RequestLike,
  params: Record<string, string>,
  env: Record<string, string | undefined> = process.env
): boolean {
  return verifyPlivoSignature({
    authToken: env.PLIVO_AUTH_TOKEN?.trim() ?? "",
    method: "POST",
    url: publicWebhookUrl(request, env),
    nonce: request.headers.get("x-plivo-signature-v3-nonce"),
    signatureHeader: request.headers.get("x-plivo-signature-v3") ?? request.headers.get("x-plivo-signature-ma-v3"),
    params,
  });
}
