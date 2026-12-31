import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { resolveAccountDoc } from "@/lib/integrations/accounts";
import { decrypt } from "@/lib/utils/encryption";
import { ensureValidToken } from "../gmail/client";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("GoogleDrive:Client");

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";

/** Google's own document types, which must be exported rather than downloaded. */
const GOOGLE_EXPORT_TYPES: Record<string, string> = {
  "application/vnd.google-apps.document": "text/plain",
  "application/vnd.google-apps.spreadsheet": "text/csv",
  "application/vnd.google-apps.presentation": "text/plain",
};

/** Text-like types Rearvy can read directly. Everything else is metadata only. */
const READABLE_TYPES = new Set([
  "text/plain",
  "text/markdown",
  "text/csv",
  "text/html",
  "application/json",
  "application/xml",
  "text/xml",
]);

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_SIZE = 100;

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  size: number | null;
  modifiedTime: string | null;
  createdTime: string | null;
  webViewLink: string | null;
  owners: string[];
  shared: boolean;
  trashed: boolean;
  folder: boolean;
};

function asString(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

/**
 * Normalizes one Drive API file resource. Every field is optional in the API,
 * so a partial response yields a usable record rather than throwing.
 */
export function normalizeDriveFile(raw: unknown): DriveFile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const id = asString(record.id);
  if (!id) return null;
  const mimeType = asString(record.mimeType, "application/octet-stream");
  const sizeValue = Number(record.size);
  return {
    id,
    name: asString(record.name, "Untitled"),
    mimeType,
    size: Number.isFinite(sizeValue) && sizeValue >= 0 ? sizeValue : null,
    modifiedTime: asString(record.modifiedTime) || null,
    createdTime: asString(record.createdTime) || null,
    webViewLink: asString(record.webViewLink) || null,
    owners: Array.isArray(record.owners)
      ? record.owners
          .map((owner) =>
            owner && typeof owner === "object"
              ? asString((owner as Record<string, unknown>).emailAddress)
              : ""
          )
          .filter(Boolean)
          .slice(0, 10)
      : [],
    shared: record.shared === true,
    trashed: record.trashed === true,
    folder: mimeType === "application/vnd.google-apps.folder",
  };
}

/**
 * Escapes a value for a Drive `q` query. Drive uses single-quoted literals, so
 * an unescaped apostrophe in a filename would otherwise break the query — or
 * let a crafted name inject query terms.
 */
export function escapeDriveQueryValue(value: string) {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

export type DriveSearchOptions = {
  query?: string | null;
  folderId?: string | null;
  mimeType?: string | null;
  includeTrashed?: boolean;
  modifiedAfter?: string | null;
};

/** Builds the Drive `q` expression for a search. Trashed files are excluded. */
export function buildDriveQuery(options: DriveSearchOptions = {}) {
  const clauses: string[] = [];
  if (!options.includeTrashed) clauses.push("trashed = false");
  const text = asString(options.query);
  if (text) {
    clauses.push(`(name contains '${escapeDriveQueryValue(text)}' or fullText contains '${escapeDriveQueryValue(text)}')`);
  }
  const folderId = asString(options.folderId);
  if (folderId) {
    clauses.push(`'${escapeDriveQueryValue(folderId)}' in parents`);
  }
  const mimeType = asString(options.mimeType);
  if (mimeType) {
    clauses.push(`mimeType = '${escapeDriveQueryValue(mimeType)}'`);
  }
  const modifiedAfter = asString(options.modifiedAfter);
  if (modifiedAfter) {
    const date = new Date(modifiedAfter);
    if (Number.isFinite(date.getTime())) {
      clauses.push(`modifiedTime > '${date.toISOString()}'`);
    }
  }
  return clauses.join(" and ");
}

/** How a file's content can be retrieved, or why it cannot be. */
export function resolveDriveReadStrategy(mimeType: string) {
  const exportType = GOOGLE_EXPORT_TYPES[mimeType];
  if (exportType) {
    return { kind: "export" as const, exportMimeType: exportType };
  }
  if (READABLE_TYPES.has(mimeType) || mimeType.startsWith("text/")) {
    return { kind: "download" as const, exportMimeType: null };
  }
  return { kind: "unsupported" as const, exportMimeType: null };
}

/**
 * Loads a valid Google access token for Drive. A dedicated Drive connection is
 * preferred; a Gmail connection is only used when it actually carries the Drive
 * scope, so a request never fails halfway through with a permission error.
 */
export async function getValidDriveToken(
  userId: string,
  /** Names one of several Google accounts; the default account otherwise. */
  accountHint?: string | null,
  integrationId?: string
): Promise<string | null> {
  const db = adminDb;
  const providers = ["google_drive", "gmail"];
  for (const provider of providers) {
    const doc = await resolveAccountDoc(db, userId, provider, { accountHint: accountHint ?? null, integrationId });
    if (!doc) continue;

    const integration = doc.data();
    if (
      provider === "gmail" &&
      !String(integration.scope || "").includes("drive")
    ) {
      continue;
    }
    const refreshIv = integration.sync_cursor?.refresh_iv;
    if (
      !integration.access_token_enc ||
      !integration.token_iv ||
      !integration.refresh_token_enc ||
      !refreshIv
    ) {
      log.warn(`Google Drive credentials incomplete for integration ${doc.id}`);
      continue;
    }
    try {
      return await ensureValidToken(db, doc.id, {
        accessToken: decrypt(integration.access_token_enc, integration.token_iv),
        refreshToken: decrypt(integration.refresh_token_enc, refreshIv),
        tokenExpiresAt: new Date(integration.token_expires_at || Date.now()),
      });
    } catch (error) {
      log.error("Failed to ensure a valid Google Drive token", error);
    }
  }
  return null;
}

async function driveRequest(
  token: string,
  path: string,
  init: RequestInit = {},
  base = DRIVE_API
) {
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.headers || {}),
    },
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(
      `Google Drive request failed (${response.status}): ${text.slice(0, 400)}`
    );
  }
  return response;
}

const FILE_FIELDS =
  "id,name,mimeType,size,modifiedTime,createdTime,webViewLink,owners(emailAddress),shared,trashed";

export async function listDriveFiles(params: {
  userId: string;
  accountHint?: string | null;
  limit?: number;
} & DriveSearchOptions) {
  const token = await getValidDriveToken(params.userId, params.accountHint);
  if (!token) {
    throw new Error("Google Drive is not connected for this account.");
  }
  const query = new URLSearchParams({
    pageSize: String(
      Math.min(Math.max(Number(params.limit) || 20, 1), MAX_PAGE_SIZE)
    ),
    fields: `files(${FILE_FIELDS}),nextPageToken`,
    orderBy: "modifiedTime desc",
    supportsAllDrives: "true",
    includeItemsFromAllDrives: "true",
  });
  const expression = buildDriveQuery(params);
  if (expression) query.set("q", expression);

  const response = await driveRequest(token, `/files?${query.toString()}`);
  const payload = (await response.json()) as { files?: unknown[] };
  return (payload.files ?? [])
    .map((file) => normalizeDriveFile(file))
    .filter((file): file is DriveFile => file !== null);
}

export async function getDriveFile(params: { userId: string; fileId: string; accountHint?: string | null }) {
  const token = await getValidDriveToken(params.userId, params.accountHint);
  if (!token) {
    throw new Error("Google Drive is not connected for this account.");
  }
  const response = await driveRequest(
    token,
    `/files/${encodeURIComponent(params.fileId)}?fields=${encodeURIComponent(
      FILE_FIELDS
    )}&supportsAllDrives=true`
  );
  return normalizeDriveFile(await response.json());
}

/**
 * Reads a file's text. Binary and unsupported formats return their metadata
 * with an explanation instead of pretending to have content.
 */
export async function readDriveFileText(params: {
  userId: string;
  accountHint?: string | null;
  fileId: string;
  maxBytes?: number;
}) {
  const file = await getDriveFile({
    accountHint: params.accountHint,
    userId: params.userId,
    fileId: params.fileId,
  });
  if (!file) {
    throw new Error("The requested Google Drive file was not found.");
  }
  const strategy = resolveDriveReadStrategy(file.mimeType);
  if (strategy.kind === "unsupported") {
    return {
      file,
      text: null,
      reason: `Rearvy can read text-based Drive files; ${file.mimeType} is not one of them.`,
    };
  }
  const limit = Math.min(
    Math.max(Number(params.maxBytes) || MAX_FILE_BYTES, 1_024),
    MAX_FILE_BYTES
  );
  if (file.size !== null && file.size > limit) {
    return {
      file,
      text: null,
      reason: `The file is ${file.size} bytes, larger than the ${limit} byte read limit.`,
    };
  }

  const token = await getValidDriveToken(params.userId, params.accountHint);
  if (!token) {
    throw new Error("Google Drive is not connected for this account.");
  }
  const path =
    strategy.kind === "export"
      ? `/files/${encodeURIComponent(params.fileId)}/export?mimeType=${encodeURIComponent(
          strategy.exportMimeType
        )}`
      : `/files/${encodeURIComponent(params.fileId)}?alt=media&supportsAllDrives=true`;
  const response = await driveRequest(token, path);
  const text = await response.text();
  return { file, text: text.slice(0, limit), reason: null };
}

/**
 * Creates a new text file. Drive writes are a consequential action: callers
 * must have obtained approval before reaching here.
 */
export async function createDriveTextFile(params: {
  userId: string;
  accountHint?: string | null;
  name: string;
  content: string;
  mimeType?: string;
  folderId?: string | null;
}) {
  const token = await getValidDriveToken(params.userId, params.accountHint);
  if (!token) {
    throw new Error("Google Drive is not connected for this account.");
  }
  const name = asString(params.name);
  if (!name) {
    throw new Error("A Drive file needs a name.");
  }
  const mimeType = asString(params.mimeType, "text/plain");
  const metadata: Record<string, unknown> = { name, mimeType };
  const folderId = asString(params.folderId);
  if (folderId) metadata.parents = [folderId];

  const boundary = `rearvy-${Date.now().toString(36)}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    `Content-Type: ${mimeType}; charset=UTF-8`,
    "",
    String(params.content ?? ""),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  const response = await driveRequest(
    token,
    `/files?uploadType=multipart&supportsAllDrives=true&fields=${encodeURIComponent(
      FILE_FIELDS
    )}`,
    {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body,
    },
    DRIVE_UPLOAD_API
  );
  return normalizeDriveFile(await response.json());
}
