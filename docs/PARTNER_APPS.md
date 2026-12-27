# Rearvy partner apps

Rearvy Apps can open a participating platform’s own signed-in workspace. Each partner adds **Sign in with Rearvy** to its standalone site and serves a dedicated HTTPS origin that accepts embedded launches. The partner remains responsible for its account matching, role checks, and feature access.

## Register a partner

Rearvy staff verify control of both HTTPS origins, review the partner’s embed policy, and configure a `REARVY_PARTNER_APPS` entry in the server’s secret store. The registry defaults to an empty list. Never expose the registry to a renderer or use a public environment variable.

| Field | Value |
| --- | --- |
| `id`, `name`, `listingId` | Stable app ID, display name, and associated Rearvy catalog listing ID |
| `clientId`, `secretHash` | Unique confidential client ID and the lowercase SHA-256 hex digest of a randomly generated client secret |
| `subjectSalt` | Stable, private, per-partner salt of at least 32 characters. For a migrating client, retain its prior effective salt to preserve existing identities. |
| `verifiedOrigins` | Exact partner origins, without paths or trailing slashes |
| `redirectUri` | Exact standalone callback URL on a verified origin |
| `embedUrl` | Exact POST entry URL on a different, dedicated verified origin |
| `enabled` | Set to `false` until the staging checks pass |

Use `REARVY_PARTNER_ISSUER` for the exact hosted HTTPS origin. It defaults to `https://www.rearvy.com`. Use the same value in MyAICrm’s `REARVY_ISSUER` and in `REARVY_DESKTOP_PARTNER_ISSUER` for a staging desktop build and its runtime. Add a Firestore TTL policy on `expireAt` for `partner_tickets`, `partner_launches`, and `partner_browser_sessions`. Access expires at request time even if Firestore has yet to delete a record.

## Standalone sign-in

Read `/.well-known/openid-configuration`. Rearvy supports a confidential client, authorization code with S256 PKCE, and `openid email`. Generate and validate state and nonce, post the code, verifier, exact callback and client credentials to the token endpoint, and verify the ID token against the issuer’s JWKS. The access token in this exchange carries no tool, AI, billing, or data permissions. Configure the RS256 JWK set in `REARVY_OIDC_SIGNING_KEYS`. Use the generator in the website scripts directory and transfer its output directly to the deployment secret store.

## Embedded handoff

1. Rearvy posts URL-encoded `ticket` and `launchId` to the registered embed URL. Check `Origin` against the exact issuer. Serve the embed origin with a CSP `frame-ancestors` containing that issuer alone. Preserve the standalone site’s frame policies.
2. POST JSON `{clientId, clientSecret, ticket, origin}` server-to-server to `/api/partner-apps/redeem`. The origin is the partner’s registered embed origin. Compare the returned `launchId` with the form’s launch ID. Use the returned verified email and pairwise subject to establish a partner session with the partner’s existing authorization checks.
3. Set Secure, HttpOnly, SameSite=None, Partitioned cookies from the embedded origin. Confirm that a subsequent request from inside the embed can read the session cookies. Post `{type: "rearvy:partner-ready", launchId}` to the exact Rearvy issuer on success, or `{type: "rearvy:partner-error", launchId, reason}` with `account`, `session`, or `unavailable` on failure.
4. Before serving protected embedded requests, validate the local session and POST `{clientId, clientSecret, launchId}` to `/api/partner-apps/validate`. Proceed only on an active response. Keep launch tickets and session credentials out of URLs and telemetry.

## MyAICrm pilot

Set the CRM’s confidential client credentials, `REARVY_ISSUER`, standalone callback, and `REARVY_EMBED_ORIGIN` on an HTTPS alias for the CRM deployment. Register `/api/auth/rearvy/embed` on that alias. Use an existing verified CRM member with the matching verified Rearvy email and a second account in a different CRM organization to validate isolation. Use test data for writes. The embedded CRM uses server-rendered reads for notifications and chat. Its direct Firebase realtime subscriptions are available on the standalone CRM.

Check first-use consent, reopening, CRM navigation and a permitted edit via Rearvy web and a packaged Electron staging build. Check standalone framing denial, cookie isolation, two-user switching, unsupported storage, concurrent redemption, disconnect, sign-out, and disabled partner access. Enable production only after those checks pass. Rollback by disabling the entry and redeploying the hosted issuer. Existing sessions fail validation against the disabled entry.
