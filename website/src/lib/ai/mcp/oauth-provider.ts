import { randomBytes } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

import { COLLECTIONS } from "@/lib/firebase/schema";
import { decrypt, encrypt } from "@/lib/utils/encryption";

/**
 * OAuth for remote MCP servers that sign people in (Composio's
 * connect.composio.dev, and any server following the MCP authorization spec).
 * The SDK does discovery, dynamic client registration, PKCE and refresh; this
 * class only keeps its state on the server's `mcp_servers` document, encrypted
 * in `oauth`. Nothing here is ever sent to a browser.
 */

export type StoredOAuth = {
  clientInformation?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  codeVerifier?: string;
};

export function readStoredOAuth(value: unknown): StoredOAuth | null {
  if (!value || typeof value !== "object") return null;
  const { encrypted, iv } = value as Record<string, unknown>;
  if (typeof encrypted !== "string" || typeof iv !== "string") return null;
  return JSON.parse(decrypt(encrypted, iv)) as StoredOAuth;
}

export function newOAuthState() {
  return randomBytes(32).toString("base64url");
}

export class StoredMcpOAuthProvider implements OAuthClientProvider {
  /** Set when the SDK wants the person sent to the server's sign-in page. */
  authorizationUrl: URL | null = null;

  constructor(
    private readonly db: Firestore,
    private readonly docId: string,
    private readonly redirect: string,
    private readonly stateValue: string,
    private stored: StoredOAuth
  ) {}

  get redirectUrl() {
    return this.redirect;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Rearvy",
      client_uri: "https://www.rearvy.com",
      redirect_uris: [this.redirect],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state() {
    return this.stateValue;
  }

  clientInformation() {
    return this.stored.clientInformation;
  }

  async saveClientInformation(clientInformation: OAuthClientInformationMixed) {
    this.stored = { ...this.stored, clientInformation };
    await this.persist();
  }

  tokens() {
    return this.stored.tokens;
  }

  async saveTokens(tokens: OAuthTokens) {
    this.stored = { ...this.stored, tokens };
    await this.persist();
  }

  redirectToAuthorization(authorizationUrl: URL) {
    this.authorizationUrl = authorizationUrl;
  }

  async saveCodeVerifier(codeVerifier: string) {
    this.stored = { ...this.stored, codeVerifier };
    await this.persist();
  }

  codeVerifier() {
    if (!this.stored.codeVerifier) throw new Error("The sign-in expired. Start it again.");
    return this.stored.codeVerifier;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    const next = { ...this.stored };
    if (scope === "all" || scope === "client") delete next.clientInformation;
    if (scope === "all" || scope === "tokens") delete next.tokens;
    if (scope === "all" || scope === "verifier") delete next.codeVerifier;
    this.stored = next;
    await this.persist();
  }

  private async persist() {
    await this.db
      .collection(COLLECTIONS.MCP_SERVERS)
      .doc(this.docId)
      .update({ oauth: encrypt(JSON.stringify(this.stored)), updated_at: new Date().toISOString() });
  }
}
