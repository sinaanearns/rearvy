import { NextRequest, NextResponse } from "next/server";

import { requireAuth } from "@/lib/firebase/middleware";
import { adminDb } from "@/lib/firebase/admin";
import { COLLECTIONS } from "@/lib/firebase/schema";

const MAX_REPOSITORIES = 40;

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (auth.error) return auth.error;

  const snapshot = await adminDb
    .collection(COLLECTIONS.GITHUB_REPOS)
    .where("user_id", "==", auth.user.uid)
    .orderBy("synced_at", "desc")
    .limit(MAX_REPOSITORIES)
    .get();

  const repositories = snapshot.docs
    .map((document) => {
      const data = document.data();
      return {
        id: document.id,
        full_name: typeof data.repo_full_name === "string" ? data.repo_full_name : null,
        html_url: typeof data.html_url === "string" ? data.html_url : null,
        default_branch: typeof data.default_branch === "string" ? data.default_branch : null,
        language: typeof data.language === "string" ? data.language : null,
        health: data.health ?? null,
        open_issues_count:
          typeof data.open_issues_count === "number" ? data.open_issues_count : 0,
        pushed_at: typeof data.pushed_at === "string" ? data.pushed_at : null,
      };
    })
    .filter((repository) => repository.full_name && repository.html_url)
    .sort((left, right) => {
      const leftScore =
        typeof left.health?.score === "number" ? left.health.score : -1;
      const rightScore =
        typeof right.health?.score === "number" ? right.health.score : -1;
      return leftScore - rightScore;
    });

  return NextResponse.json(
    {
      generated_at: new Date().toISOString(),
      repositories,
      summary: {
        total: repositories.length,
        healthy: repositories.filter((repository) => repository.health?.status === "healthy").length,
        needs_attention: repositories.filter(
          (repository) => repository.health?.status === "needs-attention"
        ).length,
        inactive: repositories.filter((repository) =>
          ["inactive", "archived"].includes(repository.health?.status)
        ).length,
      },
    },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
