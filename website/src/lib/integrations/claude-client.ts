type ClaudeAccount = { getIdToken: () => Promise<string> };

export type ClaudeConnection = {
  available: boolean;
  linked?: boolean;
  canManage?: boolean;
};

export const CLAUDE_MANAGEMENT_PATH = "/connections/claude";

export async function readClaudeConnection(account: ClaudeAccount, signal: AbortSignal): Promise<ClaudeConnection> {
  const response = await fetch("/api/integrations/claude", {
    headers: { Authorization: `Bearer ${await account.getIdToken()}` },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error("Could not check the Claude connection.");
  return response.json();
}

export async function changeClaudeConnection(
  account: ClaudeAccount,
  method: "POST" | "DELETE",
  returnToAndroid = false,
): Promise<void> {
  const endpoint = returnToAndroid && method === "POST"
    ? "/api/integrations/claude?return_to=android"
    : "/api/integrations/claude";
  const response = await fetch(endpoint, {
    method,
    headers: { Authorization: `Bearer ${await account.getIdToken()}` },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new Error(typeof body?.error === "string" ? body.error : "Could not update the Claude connection.");
  }
  if (method === "POST") {
    const body = await response.json();
    const target = new URL(body.url);
    if (target.origin !== "https://auth.claude.com" || target.pathname !== "/oauth/authorize") {
      throw new Error("The Claude approval URL was invalid.");
    }
    window.location.assign(target.href);
  }
}
