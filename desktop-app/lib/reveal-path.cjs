"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// A file card in Maria's notch can show the file in Explorer. The path comes
// from a web page, so it is checked here instead of trusted: it must be an
// absolute local path that exists inside the user's own profile folders.

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

/**
 * Returns the normalized path when it is safe to reveal, otherwise null.
 * `roots` defaults to the user's home folder and their OneDrive folder.
 */
function getRevealablePath(
  candidate,
  { roots = [os.homedir(), process.env.OneDrive].filter(Boolean), exists = fs.existsSync } = {}
) {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > 1024) return null;
  if (candidate.includes("\0")) return null;
  // Network shares and device paths are never revealed.
  if (candidate.startsWith("\\\\") || candidate.startsWith("//")) return null;
  if (!path.isAbsolute(candidate)) return null;

  const normalized = path.normalize(candidate);
  if (!roots.some((root) => isInside(path.resolve(root), normalized))) return null;
  if (!exists(normalized)) return null;
  return normalized;
}

/** Only https links are opened from the notch, and never ones with credentials. */
function getOpenableUrl(candidate) {
  if (typeof candidate !== "string" || candidate.length === 0 || candidate.length > 2048) return null;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
  return parsed.toString();
}

module.exports = { getOpenableUrl, getRevealablePath };
