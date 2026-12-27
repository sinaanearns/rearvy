const DOCUMENT_RESOURCE_TYPES = new Set(["mainFrame", "subFrame"]);

function buildDesktopContentSecurityPolicy({ isDevelopment = false } = {}) {
  const scriptSources = [
    "'self'",
    "'unsafe-inline'",
    "blob:",
    ...(isDevelopment ? ["'unsafe-eval'"] : []),
    "https://www.googletagmanager.com",
    "https://www.google-analytics.com",
    "https://va.vercel-scripts.com",
    "https://apis.google.com",
    "https://*.firebaseapp.com",
  ];

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "form-action 'self'",
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "media-src 'self' data: blob: https:",
    "connect-src 'self' https: wss: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*",
    "worker-src 'self' blob:",
    "frame-src 'self' https://accounts.google.com https://www.google.com https://*.firebaseapp.com https://*.firebase.google.com",
    "manifest-src 'self'",
  ].join("; ");
}

function setResponseHeader(responseHeaders, name, value) {
  const nextHeaders = { ...responseHeaders };

  for (const key of Object.keys(nextHeaders)) {
    if (key.toLowerCase() === name.toLowerCase()) {
      delete nextHeaders[key];
    }
  }

  nextHeaders[name] = [value];
  return nextHeaders;
}

function applyDesktopContentSecurityPolicy({
  responseHeaders = {},
  isPackaged,
  isLocalAppUrl,
  resourceType,
}) {
  if (
    !isPackaged ||
    !isLocalAppUrl ||
    !DOCUMENT_RESOURCE_TYPES.has(resourceType)
  ) {
    return responseHeaders;
  }

  return setResponseHeader(
    responseHeaders,
    "Content-Security-Policy",
    buildDesktopContentSecurityPolicy({ isDevelopment: false })
  );
}

module.exports = {
  applyDesktopContentSecurityPolicy,
  buildDesktopContentSecurityPolicy,
};
