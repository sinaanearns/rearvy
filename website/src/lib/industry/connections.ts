import { adminDb } from "../firebase/admin";
import type { Integration } from "../firebase/schema";
import { listAccountDocs } from "../integrations/accounts";
import { getValidGoogleToken } from "../integrations/google-calendar/client";
import { getValidDriveToken } from "../integrations/google-drive/client";
import { getMicrosoftGraphAccessToken } from "../integrations/excel/sync";
import { loadGmailConnectionForUser } from "../integrations/gmail/server";
import { brokerConfig, getPaperToken, paperSnapshot } from "./alpaca";
import type { Reply, Grid } from "../manpower/domain";

const checks = {
  google_drive: [
    "Google Sheets",
    "https://www.googleapis.com/drive/v3/files?q=mimeType%3D%27application%2Fvnd.google-apps.spreadsheet%27%20and%20trashed%3Dfalse&pageSize=1&fields=files(id)",
    "files",
  ],
  excel: [
    "Excel",
    "https://graph.microsoft.com/v1.0/me/drive?$select=driveType",
    "driveType",
  ],
  gmail: [
    "Gmail",
    "https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=messagesTotal",
    "messagesTotal",
  ],
  google_calendar: [
    "Google Calendar",
    "https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=kind",
    "kind",
  ],
} as const;
type Provider = keyof typeof checks;
export async function probe(
  provider: Provider,
  token: string,
  transport: typeof fetch = fetch,
) {
  const [, url, field] = checks[provider];
  const response = await transport(url, {
    method: "GET",
    headers: { Authorization: "Bearer " + token },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401) return "Reconnect account";
  if (response.status === 403) return "Provider denied access";
  if (!response.ok) return "Provider unavailable (" + response.status + ")";
  const data = await response.json();
  if (!data || !Object.hasOwn(data, field))
    return "Unexpected provider response";
  if (provider === "excel")
    return data.driveType === "business"
      ? "Business drive reachable"
      : "Business drive required";
  if (provider === "google_drive") {
    if (!Array.isArray(data.files) || !data.files[0]?.id)
      return "Drive reachable; no sheet to check";
    const sheet = await transport(
      "https://sheets.googleapis.com/v4/spreadsheets/" +
        encodeURIComponent(data.files[0].id) +
        "?fields=spreadsheetId",
      {
        method: "GET",
        headers: { Authorization: "Bearer " + token },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      },
    );
    return sheet.ok && (await sheet.json()).spreadsheetId === data.files[0].id
      ? "Sheet metadata verified"
      : "Sheets access unavailable";
  }
  return "Live read verified";
}
async function check(uid: string, provider: Provider): Promise<Grid> {
  const app = checks[provider][0];
  try {
    const [doc] = await listAccountDocs(adminDb, uid, provider, {
      activeOnly: true,
    });
    if (!doc) return { app, status: "Connect account" };
    const data = doc.data() as Integration;
    let token: string | null = null;
    switch (provider) {
      case "gmail": {
        const result = await loadGmailConnectionForUser(
          adminDb,
          uid,
          data.provider_account_name,
        );
        if (result.ok && result.integrationId === doc.id)
          token = result.config.accessToken;
        break;
      }
      case "google_calendar":
        token = await getValidGoogleToken(uid, {
          allowGmailFallback: false,
          activeCalendarOnly: true,
        });
        break;
      case "google_drive":
        token = await getValidDriveToken(uid, null, doc.id);
        break;
      case "excel":
        token = (await getMicrosoftGraphAccessToken(adminDb, doc.id, data))
          .accessToken;
    }
    return {
      app,
      status: token ? await probe(provider, token) : "Reconnect account",
    };
  } catch {
    return { app, status: "Read failed. Check access and retry." };
  }
}
export async function checkApps(uid: string): Promise<Reply> {
  const grid = await Promise.all(
    (Object.keys(checks) as Provider[]).map((provider) => check(uid, provider)),
  );
  return {
    text: "Connection checks for your default accounts. Use /manpower connections for roster sync.",
    grid,
    connectMode: "checkapps",
  };
}
export async function brokerReport(uid: string, q: string): Promise<Reply> {
  if (q && !/^status$/i.test(q))
    return { text: "Only /broker status is supported. Trading is disabled." };
  try {
    const token = await getPaperToken(uid);
    if (!token)
      return brokerConfig()
        ? {
            text: "Connect an Alpaca paper account for read-only status and positions.",
            connectMode: "broker",
          }
        : {
            text: "Alpaca paper connection requires OAuth app configuration. No broker connected.",
          };
    const account = await paperSnapshot(token);
    return {
      text:
        "Alpaca paper account · " +
        account.status +
        " · " +
        account.positions.length +
        " open positions. Read-only.",
      grid: account.positions,
    };
  } catch {
    return {
      text: "Paper account check failed. Retry or reconnect.",
      connectMode: "broker",
    };
  }
}
