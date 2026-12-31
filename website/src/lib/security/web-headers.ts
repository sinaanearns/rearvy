export type WebSecurityHeaderOptions = {
  isDevelopment: boolean;
  isSocialApp?: boolean;
};

export function getWebSecurityHeaders({
  isDevelopment,
  isSocialApp = false,
}: WebSecurityHeaderOptions) {
  const unsafeEval = isDevelopment ? "'unsafe-eval' " : "";
  const connectSrc = ["'self'", "https:", "wss:"];

  if (isDevelopment) {
    connectSrc.push(
      "http://127.0.0.1:*",
      "http://localhost:*",
      "ws://127.0.0.1:*",
      "ws://localhost:*"
    );
  }

  const frameSrc = [
    "'self'",
    "https://accounts.google.com",
    "https://www.google.com",
    "https://*.firebaseapp.com",
    "https://*.firebase.google.com",
    "https://glims-web-434bc.web.app",
    ...(isDevelopment ? ["http://127.0.0.1:*", "http://localhost:*"] : []),
  ];

  const cspValue = `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'self'; form-action 'self'; script-src 'self' 'unsafe-inline' blob: ${unsafeEval}https://www.googletagmanager.com https://www.google-analytics.com https://va.vercel-scripts.com https://apis.google.com https://*.firebaseapp.com https://www.gstatic.com/firebasejs/11.1.0/; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; img-src 'self' data: blob: https:; font-src 'self' data: https://fonts.gstatic.com; connect-src ${connectSrc.join(" ")}; worker-src 'self' blob:; frame-src ${frameSrc.join(" ")}; upgrade-insecure-requests`;

  return {
    "Content-Security-Policy": isSocialApp
      ? `${cspValue}; media-src 'self' blob: https:`
      : `${cspValue}; media-src 'self' blob:`,
    "X-Frame-Options": "SAMEORIGIN",
    "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  } as const;
}
