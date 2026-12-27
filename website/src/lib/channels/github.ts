import { clip, fetchApi, parseJson, TtlCache } from "./http";
import {
  ChannelBackendError,
  type BackendHealth,
  type ChannelBackend,
  type ChannelItem,
  type ChannelPayload,
  type ChannelRequest,
} from "./types";

const API = "https://api.github.com";
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX_ENTRIES = 200;
const README_MAX_CHARS = 60_000;
const FILE_MAX_BYTES = 1_000_000;

/** First path segments that are GitHub site pages, not account names. */
const RESERVED_OWNERS = new Set([
  "about", "account", "apps", "collections", "contact", "enterprise", "events",
  "explore", "features", "login", "marketplace", "new", "notifications", "orgs",
  "pricing", "pulls", "issues", "search", "security", "settings", "sponsors",
  "topics", "trending", "users",
]);

export type GithubTarget =
  | { kind: "repo"; owner: string; repo: string }
  | { kind: "issue"; owner: string; repo: string; number: number; pull: boolean }
  | { kind: "file"; owner: string; repo: string; ref: string | null; path: string };

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Accepts a github.com URL (repo, issue, pull request, file) or `owner/repo`. */
export function parseGithubTarget(target: string): GithubTarget | null {
  const trimmed = target.trim().replace(/\.git$/, "");

  let segments: string[];
  try {
    const url = new URL(trimmed);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (host !== "github.com") return null;
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    segments = trimmed.split("/").filter(Boolean);
    if (segments.length !== 2) return null;
  }

  const [owner, repo, section, ...rest] = segments;
  if (!owner || !repo || RESERVED_OWNERS.has(owner.toLowerCase())) return null;
  if (!NAME.test(owner) || !NAME.test(repo)) return null;

  if (!section) return { kind: "repo", owner, repo };

  if ((section === "issues" || section === "pull") && /^\d+$/.test(rest[0] ?? "")) {
    return { kind: "issue", owner, repo, number: Number(rest[0]), pull: section === "pull" };
  }

  if ((section === "blob" || section === "tree" || section === "raw") && rest.length > 0) {
    // The ref and the path are not separable from the URL alone when a branch
    // name contains a slash; the first segment is the ref in the common case.
    const [ref, ...pathParts] = rest;
    return pathParts.length > 0
      ? { kind: "file", owner, repo, ref, path: pathParts.join("/") }
      : { kind: "repo", owner, repo };
  }

  return { kind: "repo", owner, repo };
}

const cache = new TtlCache<string>(CACHE_TTL_MS, CACHE_MAX_ENTRIES);

function readToken(): string | null {
  return process.env.GITHUB_READ_TOKEN?.trim() || null;
}

function authHeaders(accept: string): Record<string, string> {
  const token = readToken();
  return {
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function githubGet(
  path: string,
  signal: AbortSignal,
  accept = "application/vnd.github+json"
): Promise<string> {
  const key = `${readToken() ? "auth" : "anon"}|${accept}|${path}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const response = await fetchApi(`${API}${path}`, {
    headers: authHeaders(accept),
    signal,
    maxBytes: FILE_MAX_BYTES * 4,
  });

  if (response.status === 404) {
    throw new ChannelBackendError(
      "GitHub could not find that. It may not exist, or it is private (only public repositories can be read).",
      "not_found",
      { fatal: true }
    );
  }

  const exhausted =
    response.headers.get("x-ratelimit-remaining") === "0" || response.status === 429;
  if (response.status === 403 || response.status === 429) {
    if (exhausted) {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      const resetAt = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : null;
      throw new ChannelBackendError(
        `GitHub's rate limit is used up${resetAt ? ` until ${resetAt}` : ""}.`,
        "rate_limited",
        {
          fatal: true,
          fix: "Set GITHUB_READ_TOKEN (a token with no extra permissions) to raise the limit from 60 to 5,000 requests per hour.",
        }
      );
    }
    throw new ChannelBackendError("GitHub refused the request.", "blocked", { fatal: true });
  }

  if (response.status === 422) {
    throw new ChannelBackendError("GitHub rejected that search query.", "invalid_target", {
      fatal: true,
    });
  }
  if (response.status < 200 || response.status >= 300) {
    throw new ChannelBackendError(`GitHub returned status ${response.status}.`, "failed");
  }

  cache.set(key, response.text);
  return response.text;
}

interface RepoJson {
  full_name: string;
  html_url: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  stargazers_count: number;
  forks_count: number;
  open_issues_count: number;
  default_branch: string;
  pushed_at: string | null;
  topics?: string[];
  license?: { spdx_id?: string | null } | null;
  archived?: boolean;
}

async function readRepo(
  target: Extract<GithubTarget, { kind: "repo" }>,
  signal: AbortSignal
): Promise<ChannelPayload> {
  const base = `/repos/${target.owner}/${target.repo}`;
  const repo = parseJson<RepoJson>(await githubGet(base, signal), "GitHub");

  let readme = "";
  try {
    readme = await githubGet(`${base}/readme`, signal, "application/vnd.github.raw+json");
  } catch (error) {
    // A repository without a README is still worth describing.
    if (!(error instanceof ChannelBackendError) || error.code !== "not_found") throw error;
  }

  const facts = [
    repo.description ? `Description: ${repo.description}` : null,
    repo.language ? `Language: ${repo.language}` : null,
    `Stars: ${repo.stargazers_count} · Forks: ${repo.forks_count} · Open issues: ${repo.open_issues_count}`,
    repo.license?.spdx_id ? `License: ${repo.license.spdx_id}` : null,
    repo.topics?.length ? `Topics: ${repo.topics.join(", ")}` : null,
    repo.homepage ? `Homepage: ${repo.homepage}` : null,
    `Default branch: ${repo.default_branch}`,
    repo.pushed_at ? `Last push: ${repo.pushed_at}` : null,
    repo.archived ? "Status: archived" : null,
  ].filter((line): line is string => Boolean(line));

  return {
    title: repo.full_name,
    url: repo.html_url,
    content: `${facts.join("\n")}\n\nREADME:\n${clip(readme, README_MAX_CHARS) || "(no README)"}`,
  };
}

interface IssueJson {
  number: number;
  title: string;
  state: string;
  html_url: string;
  body: string | null;
  user?: { login?: string } | null;
  labels?: Array<{ name?: string } | string>;
  comments: number;
  created_at: string;
  closed_at: string | null;
  pull_request?: unknown;
}

interface CommentJson {
  user?: { login?: string } | null;
  created_at: string;
  body: string | null;
}

interface PullJson {
  merged?: boolean;
  additions?: number;
  deletions?: number;
  changed_files?: number;
}

async function readIssue(
  target: Extract<GithubTarget, { kind: "issue" }>,
  limit: number,
  signal: AbortSignal
): Promise<ChannelPayload> {
  const base = `/repos/${target.owner}/${target.repo}`;
  const issue = parseJson<IssueJson>(
    await githubGet(`${base}/issues/${target.number}`, signal),
    "GitHub"
  );
  const isPull = Boolean(issue.pull_request) || target.pull;

  const [comments, pull] = await Promise.all([
    issue.comments > 0
      ? githubGet(`${base}/issues/${target.number}/comments?per_page=${Math.min(limit * 2, 50)}`, signal).then(
          (text) => parseJson<CommentJson[]>(text, "GitHub")
        )
      : Promise.resolve([] as CommentJson[]),
    isPull
      ? githubGet(`${base}/pulls/${target.number}`, signal).then((text) =>
          parseJson<PullJson>(text, "GitHub")
        )
      : Promise.resolve(null),
  ]);

  const labels = (issue.labels ?? [])
    .map((label) => (typeof label === "string" ? label : label.name))
    .filter(Boolean);

  const header = [
    `${isPull ? "Pull request" : "Issue"} #${issue.number}: ${issue.title}`,
    `State: ${pull?.merged ? "merged" : issue.state}`,
    `Author: ${issue.user?.login ?? "unknown"} · Opened: ${issue.created_at}`,
    labels.length ? `Labels: ${labels.join(", ")}` : null,
    pull && typeof pull.changed_files === "number"
      ? `Changes: ${pull.changed_files} files, +${pull.additions ?? 0} −${pull.deletions ?? 0}`
      : null,
    `Comments: ${issue.comments}`,
  ].filter((line): line is string => Boolean(line));

  const thread = comments
    .slice(0, limit * 2)
    .map(
      (comment) =>
        `— @${comment.user?.login ?? "unknown"} (${comment.created_at}):\n${clip(comment.body, 1500)}`
    );

  return {
    title: `${target.owner}/${target.repo}#${issue.number} ${issue.title}`,
    url: issue.html_url,
    content: [header.join("\n"), "", clip(issue.body, 6000) || "(no description)", ...(thread.length ? ["", "Discussion:", ...thread] : [])].join("\n"),
  };
}

async function readFile(
  target: Extract<GithubTarget, { kind: "file" }>,
  signal: AbortSignal
): Promise<ChannelPayload> {
  const encodedPath = target.path.split("/").map(encodeURIComponent).join("/");
  const query = target.ref ? `?ref=${encodeURIComponent(target.ref)}` : "";
  const text = await githubGet(
    `/repos/${target.owner}/${target.repo}/contents/${encodedPath}${query}`,
    signal,
    "application/vnd.github.raw+json"
  );

  const fileUrl = `https://github.com/${target.owner}/${target.repo}/blob/${target.ref ?? "HEAD"}/${target.path}`;
  const folderUrl = fileUrl.replace("/blob/", "/tree/");

  // A directory comes back as a JSON array of entries rather than file text.
  if (text.trimStart().startsWith("[")) {
    try {
      const entries = JSON.parse(text) as Array<{ name: string; type: string; html_url: string }>;
      return {
        title: `${target.owner}/${target.repo}/${target.path}`,
        url: folderUrl,
        items: entries.map((entry) => ({
          title: `${entry.type === "dir" ? "📁 " : ""}${entry.name}`,
          url: entry.html_url,
        })),
      };
    } catch {
      // Not a listing; treat it as file text.
    }
  }

  if (text.includes("\u0000")) {
    throw new ChannelBackendError("That file is binary and cannot be read as text.", "invalid_target", {
      fatal: true,
    });
  }

  return {
    title: `${target.owner}/${target.repo}/${target.path}`,
    url: fileUrl,
    content: text,
  };
}

interface SearchRepoJson {
  items: Array<{
    full_name: string;
    html_url: string;
    description: string | null;
    stargazers_count: number;
    language: string | null;
    pushed_at: string | null;
  }>;
}

interface SearchIssueJson {
  items: Array<{
    title: string;
    html_url: string;
    state: string;
    body: string | null;
    comments: number;
    created_at: string;
    user?: { login?: string } | null;
    pull_request?: unknown;
    repository_url: string;
  }>;
}

async function search(request: ChannelRequest, signal: AbortSignal): Promise<ChannelPayload> {
  const query = request.target.replace(/\s+/g, " ").trim().slice(0, 256);
  if (!query) {
    throw new ChannelBackendError("A search query is required.", "invalid_target", { fatal: true });
  }

  if (request.searchKind === "issues") {
    const scoped = /\b(is|type):/i.test(query) ? query : `${query} is:issue`;
    const data = parseJson<SearchIssueJson>(
      await githubGet(
        `/search/issues?q=${encodeURIComponent(scoped)}&per_page=${request.limit}`,
        signal
      ),
      "GitHub"
    );
    return {
      items: data.items.map<ChannelItem>((item) => ({
        title: item.title,
        url: item.html_url,
        author: item.user?.login ?? null,
        publishedAt: item.created_at,
        snippet: item.body ? clip(item.body.replace(/\s+/g, " "), 240) : null,
        meta: {
          repo: item.repository_url.replace(`${API}/repos/`, ""),
          state: item.state,
          comments: item.comments,
          pullRequest: Boolean(item.pull_request),
        },
      })),
    };
  }

  const data = parseJson<SearchRepoJson>(
    await githubGet(
      `/search/repositories?q=${encodeURIComponent(query)}&per_page=${request.limit}`,
      signal
    ),
    "GitHub"
  );
  return {
    items: data.items.map<ChannelItem>((repo) => ({
      title: repo.full_name,
      url: repo.html_url,
      publishedAt: repo.pushed_at,
      snippet: repo.description ? clip(repo.description, 240) : null,
      meta: { stars: repo.stargazers_count, language: repo.language },
    })),
  };
}

const githubApiBackend: ChannelBackend = {
  id: "github-api",
  label: "GitHub REST API",
  actions: ["read", "search"],
  async probe(): Promise<BackendHealth> {
    const authenticated = Boolean(readToken());
    try {
      // /rate_limit does not count against the limit it reports.
      const response = await fetchApi(`${API}/rate_limit`, {
        headers: authHeaders("application/vnd.github+json"),
        timeoutMs: 6_000,
      });
      const remaining = parseJson<{ resources?: { core?: { remaining?: number; limit?: number } } }>(
        response.text,
        "GitHub"
      ).resources?.core;
      const detail = `${remaining?.remaining ?? "?"}/${remaining?.limit ?? "?"} requests left this hour (${authenticated ? "authenticated" : "anonymous"}).`;
      return authenticated || (remaining?.limit ?? 0) >= 1000
        ? { status: "ready", detail }
        : {
            status: "ready",
            detail,
            fix: "Optional: set GITHUB_READ_TOKEN to raise the anonymous 60/hour limit.",
          };
    } catch (error) {
      return {
        status: "unavailable",
        detail: error instanceof Error ? error.message : "GitHub could not be reached.",
      };
    }
  },
  async run(request, signal) {
    if (request.action === "search") return search(request, signal);

    const target = parseGithubTarget(request.target);
    if (!target) {
      throw new ChannelBackendError(
        "Use a github.com link to a repository, issue, pull request or file, or `owner/repo`.",
        "invalid_target",
        { fatal: true }
      );
    }

    switch (target.kind) {
      case "repo":
        return readRepo(target, signal);
      case "issue":
        return readIssue(target, request.limit, signal);
      case "file":
        return readFile(target, signal);
    }
  },
};

export const githubBackends: readonly ChannelBackend[] = [githubApiBackend];
