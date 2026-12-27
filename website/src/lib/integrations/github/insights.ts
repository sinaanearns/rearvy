import type { GitHubRepository } from "./client";

export type GitHubRepositoryHealthStatus =
  | "healthy"
  | "needs-attention"
  | "inactive"
  | "archived";

export type GitHubRepositoryHealth = {
  status: GitHubRepositoryHealthStatus;
  score: number;
  signals: string[];
};

export type GitHubWorkItem = {
  repo_full_name: string;
  issue_number: number;
  title: string;
  state: "open" | "closed";
  html_url: string;
  labels: string[];
  comments_count: number;
  updated_at_source: string;
  is_pull_request: boolean;
};

export type GitHubWorkItemPriority = {
  score: number;
  reason: string[];
  kind: "issue" | "pull_request";
};

const STALE_AFTER_DAYS = 90;
const WORK_ITEM_STALE_AFTER_DAYS = 30;

export function prioritizeGitHubWorkItem(
  item: GitHubWorkItem,
  now = new Date()
): GitHubWorkItemPriority {
  if (item.state !== "open") {
    return {
      score: 0,
      reason: ["Item is closed."],
      kind: item.is_pull_request ? "pull_request" : "issue",
    };
  }

  let score = item.is_pull_request ? 55 : 45;
  const reason: string[] = [];
  const labels = new Set(item.labels.map((label) => label.toLowerCase()));
  if (labels.has("security") || labels.has("vulnerability")) {
    score += 30;
    reason.push("Security-related work.");
  } else if (labels.has("bug") || labels.has("regression")) {
    score += 20;
    reason.push("Bug or regression.");
  }
  if (item.comments_count >= 10) {
    score += 10;
    reason.push("High community discussion.");
  }
  const updatedAt = Date.parse(item.updated_at_source);
  if (
    Number.isFinite(updatedAt) &&
    now.getTime() - updatedAt > WORK_ITEM_STALE_AFTER_DAYS * 24 * 60 * 60 * 1_000
  ) {
    score += 15;
    reason.push("No update in 30 days.");
  }
  if (!reason.length) reason.push("Open work item ready for triage.");

  return {
    score: Math.min(100, score),
    reason,
    kind: item.is_pull_request ? "pull_request" : "issue",
  };
}

export function evaluateGitHubRepositoryHealth(
  repository: Pick<
    GitHubRepository,
    | "archived"
    | "disabled"
    | "pushed_at"
    | "description"
    | "open_issues_count"
  >,
  now = new Date()
): GitHubRepositoryHealth {
  if (repository.archived) {
    return {
      status: "archived",
      score: 0,
      signals: ["Repository is archived."],
    };
  }
  if (repository.disabled) {
    return {
      status: "inactive",
      score: 0,
      signals: ["Repository is disabled."],
    };
  }

  const signals: string[] = [];
  let score = 100;
  const pushedAt = repository.pushed_at ? Date.parse(repository.pushed_at) : NaN;
  if (!Number.isFinite(pushedAt)) {
    score -= 35;
    signals.push("Repository has no recent push timestamp.");
  } else if (now.getTime() - pushedAt > STALE_AFTER_DAYS * 24 * 60 * 60 * 1_000) {
    score -= 35;
    signals.push("Repository has not been updated in 90 days.");
  }
  if (!repository.description?.trim()) {
    score -= 10;
    signals.push("Repository has no description.");
  }
  if (repository.open_issues_count > 50) {
    score -= 20;
    signals.push("Repository has a large open issue backlog.");
  } else if (repository.open_issues_count > 10) {
    score -= 10;
    signals.push("Repository has an elevated open issue backlog.");
  }

  const boundedScore = Math.max(0, Math.min(100, score));
  return {
    status: boundedScore >= 70 ? "healthy" : boundedScore >= 35 ? "needs-attention" : "inactive",
    score: boundedScore,
    signals,
  };
}
