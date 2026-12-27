export type DesktopPartnerAppsBridge = {
  open(input: { appId: string; ticket: string; launchId: string; closeSecret: string }): Promise<void>;
  closeAll(): Promise<void>;
};

const SESSION_KEY = "rearvy.partner-browser-session";
const API = "/api/partner-apps/";

export function partnerBrowserSession() {
  const existing = localStorage.getItem(SESSION_KEY);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(SESSION_KEY, id);
  return id;
}

export async function endPartnerBrowserSession(getToken: () => Promise<string | null>) {
  const sessionId = localStorage.getItem(SESSION_KEY);
  if (!sessionId) return;
  localStorage.removeItem(SESSION_KEY);
  const token = await getToken();
  if (!token) return;
  await fetch(API + "sign-out", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ sessionId }),
    signal: AbortSignal.timeout(2500),
    keepalive: true,
  });
}
