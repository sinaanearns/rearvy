/**
 * Generic application resolution.
 *
 * The workflow executor previously needed an exact executable path or a Windows
 * Start Menu name. This module turns whatever a person or an agent actually
 * says — "spotify", "vs code", "my notes app" — into a ranked list of concrete
 * launch targets across Windows, macOS, and Linux.
 *
 * It is deliberately pure: the caller supplies the installed-app inventory and
 * the platform, so resolution is testable without a desktop session and cannot
 * launch anything by itself.
 */

/**
 * Common names people use that do not match the installed app's own name.
 * Keys are normalized queries; values are normalized names to try as well.
 */
const ALIASES = new Map([
  ["vscode", ["visual studio code", "code"]],
  ["vs code", ["visual studio code", "code"]],
  ["code editor", ["visual studio code"]],
  ["chrome", ["google chrome"]],
  ["edge", ["microsoft edge"]],
  ["explorer", ["file explorer", "windows explorer"]],
  ["finder", ["finder"]],
  ["files", ["file explorer", "finder", "nautilus"]],
  ["terminal", ["windows terminal", "terminal", "iterm", "iterm2", "gnome terminal"]],
  ["cmd", ["command prompt"]],
  ["powershell", ["windows powershell", "powershell"]],
  ["word", ["microsoft word"]],
  ["excel", ["microsoft excel"]],
  ["powerpoint", ["microsoft powerpoint"]],
  ["outlook", ["microsoft outlook"]],
  ["teams", ["microsoft teams"]],
  ["photoshop", ["adobe photoshop"]],
  ["illustrator", ["adobe illustrator"]],
  ["premiere", ["adobe premiere pro"]],
  ["after effects", ["adobe after effects"]],
  ["resolve", ["davinci resolve"]],
  ["notes", ["notes", "notepad", "sticky notes"]],
  ["notepad", ["notepad", "notepad++"]],
  ["browser", ["google chrome", "microsoft edge", "firefox", "safari"]],
  ["music", ["spotify", "music", "apple music"]],
  ["mail", ["mail", "microsoft outlook", "thunderbird"]],
  ["calendar", ["calendar", "microsoft outlook"]],
]);

/** Words that carry no identifying signal in an app request. */
const FILLER_WORDS = new Set([
  "app",
  "application",
  "program",
  "the",
  "my",
  "open",
  "launch",
  "start",
  "run",
  "please",
  "for",
  "me",
  "on",
  "desktop",
]);

const EXECUTABLE_SUFFIX = /\.(exe|app|lnk|url|desktop|sh|bat|cmd|com)$/i;

function normalizeName(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(EXECUTABLE_SUFFIX, "")
    .replace(/[_\-.]+/g, " ")
    .replace(/[^a-z0-9+ ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function meaningfulTokens(value) {
  return normalizeName(value)
    .split(" ")
    .filter((token) => token && !FILLER_WORDS.has(token));
}

/**
 * Ordered candidate names for a query: the query itself first, then any alias
 * expansions. Order matters — an exact match on the literal query outranks an
 * exact match on an alias.
 */
function candidateNames(query) {
  const normalized = normalizeName(query);
  const stripped = meaningfulTokens(query).join(" ");
  const candidates = [normalized];
  if (stripped && stripped !== normalized) candidates.push(stripped);
  for (const key of [normalized, stripped]) {
    for (const alias of ALIASES.get(key) ?? []) {
      const normalizedAlias = normalizeName(alias);
      if (!candidates.includes(normalizedAlias)) candidates.push(normalizedAlias);
    }
  }
  return candidates.filter(Boolean);
}

/**
 * Score one installed app against one candidate name. Higher is better; 0 means
 * no usable relationship. Scores are deliberately coarse and ordered by how
 * confident a person would be, not by string distance alone.
 */
function scoreName(candidate, appName) {
  const name = normalizeName(appName);
  if (!candidate || !name) return 0;
  if (name === candidate) return 100;
  if (name.startsWith(`${candidate} `)) return 85;
  if (name.endsWith(` ${candidate}`)) return 75;
  if (name.includes(` ${candidate} `)) return 70;

  const candidateTokens = candidate.split(" ").filter(Boolean);
  const nameTokens = new Set(name.split(" ").filter(Boolean));
  if (candidateTokens.length > 0) {
    const matched = candidateTokens.filter((token) => nameTokens.has(token));
    if (matched.length === candidateTokens.length) return 65;
    if (matched.length > 0) {
      // Partial token overlap only counts when it is most of the request.
      const share = matched.length / candidateTokens.length;
      if (share >= 0.5) return Math.round(30 + share * 20);
    }
  }

  // A short query that prefixes a longer app name ("photo" -> "photos").
  if (candidate.length >= 4 && name.startsWith(candidate)) return 45;
  return 0;
}

function bestScoreForApp(candidates, app) {
  let best = 0;
  const searchable = [app.name, app.appId, app.path];
  candidates.forEach((candidate, index) => {
    // Later candidates are alias expansions and rank slightly below the literal
    // query so an exact name always wins.
    const penalty = index * 3;
    for (const field of searchable) {
      if (!field) continue;
      const score = scoreName(candidate, field);
      if (score > 0) best = Math.max(best, Math.max(1, score - penalty));
    }
  });
  return best;
}

function launchTargetFor(app, platform) {
  if (platform === "darwin") {
    return app.path
      ? { kind: "path", value: app.path }
      : { kind: "open", value: app.name };
  }
  if (platform === "win32") {
    if (app.appId) return { kind: "startApp", value: app.appId };
    if (app.path) return { kind: "path", value: app.path };
    return { kind: "name", value: app.name };
  }
  if (app.path) return { kind: "path", value: app.path };
  if (app.desktopEntry) return { kind: "desktopEntry", value: app.desktopEntry };
  return { kind: "name", value: app.name };
}

/**
 * Resolves an app request against an installed-app inventory.
 *
 * Returns the ranked matches rather than a single answer: when the top two are
 * close the caller should ask rather than guess, which is what `ambiguous`
 * reports.
 */
function resolveAppTarget(query, installedApps, options = {}) {
  const platform = options.platform || process.platform;
  const limit = Math.min(Math.max(Number(options.limit) || 5, 1), 20);
  const candidates = candidateNames(query);
  if (candidates.length === 0 || !Array.isArray(installedApps)) {
    return { query: String(query ?? ""), matches: [], ambiguous: false, resolved: null };
  }

  const scored = installedApps
    .filter((app) => app && typeof app === "object" && app.name)
    .map((app) => ({
      app,
      score: bestScoreForApp(candidates, app),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      // Stable, predictable ordering for equal scores.
      return String(left.app.name).localeCompare(String(right.app.name));
    })
    .slice(0, limit)
    .map((entry) => ({
      name: entry.app.name,
      score: entry.score,
      appId: entry.app.appId ?? null,
      path: entry.app.path ?? null,
      target: launchTargetFor(entry.app, platform),
    }));

  const ambiguous =
    scored.length > 1 &&
    scored[0].score < 85 &&
    scored[0].score - scored[1].score < 10;

  return {
    query: String(query ?? ""),
    matches: scored,
    ambiguous,
    resolved: scored.length > 0 && !ambiguous ? scored[0] : null,
  };
}

/**
 * A last-resort launch plan for a request that matched nothing installed.
 * Returning a web destination is only correct once native resolution has
 * failed, so this never runs ahead of `resolveAppTarget`.
 */
function webFallbackFor(query, knownWebApps = {}) {
  const normalized = normalizeName(query);
  const url = knownWebApps[normalized];
  return typeof url === "string" && /^https?:\/\//i.test(url)
    ? { kind: "url", value: url }
    : null;
}

module.exports = {
  ALIASES,
  candidateNames,
  normalizeName,
  meaningfulTokens,
  resolveAppTarget,
  scoreName,
  webFallbackFor,
};
