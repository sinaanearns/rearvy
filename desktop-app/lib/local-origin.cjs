"use strict";

/**
 * Loopback checks shared by every desktop trust boundary (renderer IPC,
 * main-window navigation and the browser relay).
 *
 * Hosts are compared exactly after WHATWG URL parsing. A string-prefix test
 * such as `origin.startsWith("http://localhost")` also accepts attacker hosts
 * like `http://localhost.evil.example` or `http://127.0.0.1.evil.example`.
 */

function normalizeHostname(hostname) {
  return String(hostname || "").trim().toLowerCase();
}

/**
 * `*.localhost` is resolved to loopback by Chromium and never reaches DNS
 * (RFC 6761), so it is as local as `localhost` itself.
 */
function isLoopbackHostname(hostname) {
  const normalized = normalizeHostname(hostname);
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

function parseUrl(value) {
  if (typeof value !== "string" || !value) {
    return null;
  }

  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** True for an http(s) URL or origin whose host is exactly a loopback name. */
function isLoopbackHttpOrigin(value) {
  const parsed = parseUrl(value);
  return Boolean(
    parsed &&
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      isLoopbackHostname(parsed.hostname)
  );
}

/**
 * Validates an HTTP `Host` header value (`hostname[:port]`) against loopback
 * names. A DNS-rebinding page is same-origin with a loopback server but still
 * sends its own hostname in `Host`, so this defeats rebinding.
 */
function isLoopbackHostHeader(hostHeader) {
  if (typeof hostHeader !== "string" || !hostHeader.trim()) {
    return false;
  }

  // `localhost@evil.example` parses with hostname `evil.example`, so smuggled
  // hosts fail the hostname check below.
  const parsed = parseUrl(`http://${hostHeader.trim()}`);
  return Boolean(parsed && isLoopbackHostname(parsed.hostname));
}

module.exports = {
  isLoopbackHostHeader,
  isLoopbackHostname,
  isLoopbackHttpOrigin,
  parseUrl,
};
