/**
 * Generated documents are opened from a `blob:` URL the page creates for
 * itself. Such a URL carries the origin of the page that made it, so only a
 * blob made by this app's own origin may open in a viewer window. A blob from
 * any other origin, and every other non-http scheme, stays blocked.
 */
function isAppBlobUrl(rawUrl, appUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "blob:") return false;
    return parsed.origin !== "null" && parsed.origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

module.exports = { isAppBlobUrl };
