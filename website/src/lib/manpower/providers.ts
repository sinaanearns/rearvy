import { adminDb } from "../firebase/admin";
import { COLLECTIONS, type Integration } from "../firebase/schema";
import { getValidDriveToken } from "../integrations/google-drive/client";
import { getMicrosoftGraphAccessToken } from "../integrations/excel/sync";
import { listAccountDocs } from "../integrations/accounts";
import { columns, parseSheet } from "./reconcile";
import { need, StaffingError } from "./domain";
import type { AdminAction } from "./intent";

export type Link = Extract<AdminAction, { op: "link" }> & {
  owner: string;
  scope: string;
  member: string;
  accountIdentity: string;
  tabId: string;
};
export async function accounts(uid: string) {
  return (
    await Promise.all(
      ["google_drive", "excel"].map(async (provider) =>
        (
          await listAccountDocs(adminDb, uid, provider, { activeOnly: true })
        ).map((d) => ({
          provider: provider === "excel" ? "excel" : "google",
          account: d.id,
          label: String(
            d.data().provider_account_name ||
              d.data().provider_account_id ||
              d.id,
          ),
        })),
      ),
    )
  ).flat();
}
const encoded = (s: string) => encodeURIComponent(s).replace(/'/g, "%27");
export async function sheet(link: Link) {
  const ref = adminDb.collection(COLLECTIONS.INTEGRATIONS).doc(link.account);
  const account = (await ref.get()).data() as Integration | undefined;
  const excel = link.provider === "excel";
  need(
    account &&
      account.user_id === link.owner &&
      account.status === "active" &&
      account.provider === (excel ? "excel" : "google_drive"),
    "Reconnect the selected account.",
  );
  need(
    account.scopes?.some((scope) =>
      excel
        ? /(^|\/)Files\.ReadWrite(\.All)?$/i.test(scope)
        : scope === "https://www.googleapis.com/auth/spreadsheets",
    ),
    "Reconnect this account from /manpower connections to grant spreadsheet write access.",
  );
  const identity = account.provider_account_id || account.provider_account_name;
  need(
    identity && (!link.accountIdentity || identity === link.accountIdentity),
    "The connected account changed. Link it again.",
  );
  const token = excel
    ? (await getMicrosoftGraphAccessToken(adminDb, ref.id, account)).accessToken
    : await getValidDriveToken(link.owner, null, ref.id);
  need(token, "Reconnect the spreadsheet account.");
  return openRoster(link, token, identity);
}
export async function openRoster(
  link: Link,
  token: string,
  identity: string,
  transport: typeof fetch = fetch,
) {
  const excel = link.provider === "excel";
  const api = async <T>(
    url: string,
    method = "GET",
    payload?: object,
  ): Promise<T> => {
    const response = await transport(url, {
      method,
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: payload ? JSON.stringify(payload) : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    if (!excel && response.status === 403) {
      // Only surface a known reason. Raw Google errors can contain project IDs.
      const body = await response.json().catch(() => null);
      const details: unknown = body?.error?.details;
      if (Array.isArray(details) && details.some((d) => d?.reason === "SERVICE_DISABLED")) {
        const service = new URL(url).hostname === "sheets.googleapis.com" ? "Sheets" : "Drive";
        throw new StaffingError(
          `Enable the Google ${service} API in the connected app's Google Cloud project, then retry.`,
        );
      }
    }
    need(
      response.ok,
      "Spreadsheet access failed (" +
        response.status +
        "). Check the file, tab and write permission.",
    );
    return response.json() as Promise<T>;
  };
  need(
    /^[\w!-]{3,250}$/.test(link.file),
    "Use the file ID, not a sharing URL.",
  );
  const graph = "https://graph.microsoft.com/v1.0/me/drive";
  const file = encoded(link.file);
  const base = excel
    ? graph + "/items/" + file + "/workbook/worksheets/"
    : "https://sheets.googleapis.com/v4/spreadsheets/" + file;
  let tabId = "",
    tabName = "";
  if (excel) {
    const drive = await api<{ driveType: string }>(
      graph + "?$select=driveType",
    );
    need(
      drive.driveType === "business",
      "Automatic Excel updates require OneDrive for Business. You can still use Excel and CSV files in chat.",
    );
    const tab = await api<{ id: string; name: string }>(
      base + encoded(link.tabId || link.tab) + "?$select=id,name",
    );
    tabId = tab.id;
    tabName = tab.name;
  } else {
    const access = await api<{ capabilities?: { canEdit?: boolean } }>(
      "https://www.googleapis.com/drive/v3/files/" +
        file +
        "?fields=capabilities(canEdit)&supportsAllDrives=true",
    );
    need(
      access.capabilities?.canEdit,
      "Choose an editable Google spreadsheet.",
    );
    const meta = await api<{
      sheets: { properties: { sheetId: number; title: string } }[];
    }>(base + "?fields=sheets(properties(sheetId,title))");
    const tab = meta.sheets.find((s) =>
      link.tabId
        ? String(s.properties.sheetId) === link.tabId
        : s.properties.title === link.tab,
    );
    need(tab, "Choose a valid spreadsheet tab.");
    tabId = String(tab.properties.sheetId);
    tabName = tab.properties.title;
  }
  need(
    tabId && (!link.tabId || link.tabId === tabId),
    "The linked worksheet has changed.",
  );
  const graphTab = base + encoded(tabId);
  const values =
    base + "/values/" + encoded("'" + tabName.replaceAll("'", "''") + "'!");
  async function read(range?: string) {
    if (!excel) {
      const res = await api<{ values?: unknown[][] }>(
        values + (range || "A1:H") + "?valueRenderOption=FORMULA",
      );
      return res.values || [];
    }
    const res = await api<{
      values: unknown[][];
      formulas?: unknown[][];
      rowIndex: number;
      columnIndex: number;
    }>(
      graphTab +
        (range
          ? "/range(address='" + range + "')"
          : "/usedRange(valuesOnly=true)") +
        "?$select=values,formulas,rowIndex,columnIndex",
    );
    need(
      range || (!res.rowIndex && !res.columnIndex),
      "The roster must start at A1.",
    );
    need(
      !res.formulas?.some((row) =>
        row.slice(0, 8).some((v) => typeof v === "string" && v.startsWith("=")),
      ),
      "Use plain values in the eight staffing columns.",
    );
    return res.values;
  }
  const table = await read();
  const byId = parseSheet(table);
  const write = async (
    index: number,
    updates: { before?: string[]; output: string[] }[],
  ) => {
    need(
      updates.length && index >= 2 && index + updates.length <= 5002,
      "Roster exceeds 5,000 rows.",
    );
    const range = "A" + index + ":H" + (index + updates.length - 1);
    const current = await read(range);
    const same = (row: unknown[] | undefined, expected?: string[]) =>
      columns.every(
        (_, i) => String(row?.[i] ?? "").trim() === (expected?.[i] || ""),
      );
    need(
      updates.every(({ before }, i) => same(current[i], before)),
      "The worksheet changed. Retry after checking the row.",
    );
    if (excel)
      await api(graphTab + "/range(address='" + range + "')", "PATCH", {
        // Keep identifiers and ISO dates as literal text on the dedicated tab.
        numberFormat: updates.map(() => columns.map(() => "@")),
        values: updates.map((u) => u.output),
      });
    else
      await api(base + ":batchUpdate", "POST", {
        requests: [
          {
            updateCells: {
              start: {
                sheetId: Number(tabId),
                rowIndex: index - 1,
                columnIndex: 0,
              },
              rows: updates.map(({ output }) => ({
                values: output.map((stringValue) => ({
                  userEnteredValue: { stringValue },
                })),
              })),
              fields: "userEnteredValue",
            },
          },
        ],
      });
    const confirmed = await read(range);
    need(
      updates.every(({ output }, i) => same(confirmed[i], output)),
      "Write unconfirmed. The next check will reconcile it.",
    );
  };
  return { byId, write, appendIndex: table.length + 1, tabId, identity };
}
