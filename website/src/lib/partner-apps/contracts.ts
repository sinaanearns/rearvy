import { z } from "zod";

export const opaqueSecret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const browserSessionId = z.uuid();
export const PARTNER_FRAME_SANDBOX = "allow-scripts allow-forms allow-same-origin allow-downloads";

export const authorizationRequest = z.object({
  client_id: z.string().min(1).max(128),
  redirect_uri: z.string().max(2048),
  response_type: z.literal("code"),
  scope: z.string().max(128).refine((value) => {
    const scopes = value.split(" ");
    return scopes.includes("openid") && scopes.includes("email") &&
      scopes.every((scope) => scope === "openid" || scope === "email");
  }),
  state: z.string().regex(/^[A-Za-z0-9._~-]{16,256}$/),
  nonce: z.string().regex(/^[A-Za-z0-9._~-]{16,256}$/),
  code_challenge: opaqueSecret,
  code_challenge_method: z.literal("S256"),
});
