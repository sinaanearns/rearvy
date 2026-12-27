import { NextRequest, NextResponse } from "next/server";
import { isRequestBodyError, readJsonRecord } from "@/lib/api/request-body";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import { getUserFromRequest } from "@/lib/firebase/server";
import {
  buildFolderProjectIdentity,
  selectFolderProjectCandidate,
  type FolderProjectCandidate,
} from "@/lib/projects/folder-project";
import { createServerLogger } from "@/lib/server-logger";

const log = createServerLogger("ResolveFolderProjectApi");

class FolderProjectRouteError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

function optionalString(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export async function POST(request: NextRequest) {
  try {
    const { data, error } = await getUserFromRequest(request);
    if (error || !data.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const userId = data.user.id;

    const body = await readJsonRecord(request);
    const folderPath = optionalString(body.folderPath);
    const chatId = optionalString(body.chatId);
    if (!folderPath) {
      return NextResponse.json({ error: "Folder path is required" }, { status: 400 });
    }

    let identity;
    try {
      identity = buildFolderProjectIdentity(userId, folderPath);
    } catch (identityError) {
      return NextResponse.json(
        {
          error:
            identityError instanceof Error
              ? identityError.message
              : "Folder path is invalid",
        },
        { status: 400 }
      );
    }

    const ownerProjectsSnapshot = await adminDb
      .collection(COLLECTIONS.PROJECTS)
      .where("user_id", "==", userId)
      .get();
    const projectCandidates = ownerProjectsSnapshot.docs.map<FolderProjectCandidate>((doc) => ({
      ...(doc.data() as Omit<FolderProjectCandidate, "id">),
      id: doc.id,
    }));
    const existingCandidate = selectFolderProjectCandidate(projectCandidates, identity);
    const projectRef = adminDb
      .collection(COLLECTIONS.PROJECTS)
      .doc(existingCandidate?.id ?? identity.projectId);
    const chatRef = chatId
      ? adminDb.collection(COLLECTIONS.CHATS).doc(chatId)
      : null;
    const now = new Date();

    const result = await adminDb.runTransaction(async (transaction) => {
      const projectSnapshot = await transaction.get(projectRef);
      const chatSnapshot = chatRef ? await transaction.get(chatRef) : null;
      const project = projectSnapshot.data() as Record<string, unknown> | undefined;
      const chat = chatSnapshot?.data() as Record<string, unknown> | undefined;

      if (chatRef) {
        if (!chatSnapshot?.exists || !chat) {
          throw new FolderProjectRouteError("Chat not found", 404);
        }
        if (chat.user_id !== userId) {
          throw new FolderProjectRouteError(
            "Only the chat owner can assign a folder project",
            403
          );
        }
      }

      let projectName = identity.folderName;
      if (projectSnapshot.exists) {
        if (project?.user_id !== userId) {
          throw new FolderProjectRouteError("Project is not available", 403);
        }
        if (project?.is_archived === true) {
          throw new FolderProjectRouteError("Project is archived", 409);
        }

        const existingWorkspaceKey = optionalString(project?.workspace_key);
        if (existingWorkspaceKey && existingWorkspaceKey !== identity.workspaceKey) {
          throw new FolderProjectRouteError(
            "The matching project is already assigned to another folder",
            409
          );
        }

        projectName = optionalString(project?.name) ?? identity.folderName;
        transaction.update(projectRef, {
          workspace_key: identity.workspaceKey,
          workspace_name: identity.folderName,
          workspace_source: "local_folder",
          updated_at: now,
        });
      } else {
        transaction.set(projectRef, {
          id: projectRef.id,
          user_id: userId,
          name: identity.folderName,
          description: "Local folder assigned from Rearvy desktop.",
          template_id: null,
          participant_ids: [userId],
          workspace_key: identity.workspaceKey,
          workspace_name: identity.folderName,
          workspace_source: "local_folder",
          is_archived: false,
          created_at: now,
          updated_at: now,
        });
      }

      if (chatRef) {
        transaction.update(chatRef, {
          project_id: projectRef.id,
          updated_at: now.toISOString(),
        });
      }

      return {
        project: { id: projectRef.id, name: projectName },
        created: !projectSnapshot.exists,
      };
    });

    return NextResponse.json(result);
  } catch (error) {
    if (isRequestBodyError(error)) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof FolderProjectRouteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    log.error("Failed to resolve folder project:", error);
    return NextResponse.json(
      { error: "Failed to organize this folder as a project" },
      { status: 500 }
    );
  }
}
