import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";
import {
  prioritizeGitHubWorkItem,
  type GitHubWorkItem,
} from "@/lib/integrations/github/insights";

const MAX_ITEMS_PER_KIND = 100;
const MAX_RESULTS = 50;

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const [issues, pullRequests] = await Promise.all([
    adminDb
      .collection(COLLECTIONS.GITHUB_ISSUES)
      .where("user_id", "==", auth.user.uid)
      .limit(MAX_ITEMS_PER_KIND)
      .get(),
    adminDb
      .collection(COLLECTIONS.GITHUB_PULL_REQUESTS)
      .where("user_id", "==", auth.user.uid)
      .limit(MAX_ITEMS_PER_KIND)
      .get(),
  ]);

  const items = [...issues.docs, ...pullRequests.docs]
    .map((document): (GitHubWorkItem & { id: string }) | null => {
      const data = document.data();
      if (
        typeof data.repo_full_name !== "string" ||
        typeof data.title !== "string" ||
        typeof data.html_url !== "string" ||
        (data.state !== "open" && data.state !== "closed")
      ) {
        return null;
      }
      const item: GitHubWorkItem = {
        repo_full_name: data.repo_full_name,
        issue_number:
          typeof data.issue_number === "number" ? data.issue_number : 0,
        title: data.title,
        state: data.state,
        html_url: data.html_url,
        labels: Array.isArray(data.labels)
          ? data.labels.filter((label): label is string => typeof label === "string")
          : [],
        comments_count:
          typeof data.comments_count === "number" ? data.comments_count : 0,
        updated_at_source:
          typeof data.updated_at_source === "string"
            ? data.updated_at_source
            : "",
        is_pull_request: Boolean(data.is_pull_request),
      };
      return { id: document.id, ...item };
    })
    .filter((item): item is GitHubWorkItem & { id: string } => item !== null)
    .filter((item) => item.state === "open")
    .map((item) => ({ ...item, priority: prioritizeGitHubWorkItem(item) }))
    .sort((left, right) => right.priority.score - left.priority.score)
    .slice(0, MAX_RESULTS);

  return NextResponse.json(
    {
      generated_at: new Date().toISOString(),
      items,
      summary: {
        total: items.length,
        issues: items.filter((item) => item.priority.kind === "issue").length,
        pull_requests: items.filter(
          (item) => item.priority.kind === "pull_request"
        ).length,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
