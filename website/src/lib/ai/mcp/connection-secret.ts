import { decrypt, encrypt } from "@/lib/utils/encryption";

/**
 * Endpoint details for MCP servers whose URL or headers are themselves a
 * credential (Composio, Zapier and n8n MCP URLs embed a secret; some need an
 * API-key header). They are stored encrypted in `connection_secret`; the
 * document's `url` keeps only the origin for display. Decrypt only at the
 * moment of connecting, and never return the result to a client.
 */

export type McpConnectionSecret = { url: string; headers: Record<string, string> };
export type EncryptedMcpConnection = { encrypted: string; iv: string };

export function encryptMcpConnection(secret: McpConnectionSecret): EncryptedMcpConnection {
  return encrypt(JSON.stringify(secret));
}

export function decryptMcpConnection(value: unknown): McpConnectionSecret | null {
  if (!value || typeof value !== "object") return null;
  const { encrypted, iv } = value as Record<string, unknown>;
  if (typeof encrypted !== "string" || typeof iv !== "string") return null;
  const parsed = JSON.parse(decrypt(encrypted, iv)) as Partial<McpConnectionSecret>;
  if (typeof parsed.url !== "string") return null;
  const headers = parsed.headers && typeof parsed.headers === "object" ? parsed.headers : {};
  return {
    url: parsed.url,
    headers: Object.fromEntries(Object.entries(headers).filter((entry): entry is [string, string] => typeof entry[1] === "string")),
  };
}
