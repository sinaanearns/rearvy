import type { Firestore } from "firebase-admin/firestore";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { resolveAccountDoc } from "@/lib/integrations/accounts";
import { decrypt } from "@/lib/utils/encryption";
import { NotionConfig, searchNotion } from "./client";

export interface NotionConnection {
  ok: true;
  integrationId: string;
  config: NotionConfig;
}

export interface NotionConnectionError {
  ok: false;
  errorCode: string;
  message: string;
}

export async function loadNotionConnectionForUser(
  db: Firestore,
  userId: string,
  /** Names one of several Notion workspaces; the default otherwise. */
  accountHint?: string | null,
): Promise<NotionConnection | NotionConnectionError> {
  // The named account, or the platform's default when several are connected.
  const snapshotDoc = await resolveAccountDoc(db, userId, "notion", {
    accountHint: accountHint ?? null,
    activeOnly: false,
  });

  if (!snapshotDoc) {
    return {
      ok: false,
      errorCode: "NOTION_NOT_CONNECTED",
      message: "Notion is not connected for this workspace.",
    };
  }

  const doc = snapshotDoc;
  const integration = doc.data() as Record<string, unknown>;

  if (!integration.access_token_enc || !integration.token_iv) {
    return {
      ok: false,
      errorCode: "NOTION_AUTH_INCOMPLETE",
      message: "Notion is connected, but the saved OAuth tokens are incomplete.",
    };
  }

  return {
    ok: true,
    integrationId: doc.id,
    config: {
      accessToken: decrypt(
        integration.access_token_enc as string,
        integration.token_iv as string,
      ),
    },
  };
}

export async function searchNotionPages(
  connection: NotionConnection,
  query: string,
  pageSize = 20,
) {
  return searchNotion(connection.config, query, pageSize);
}
