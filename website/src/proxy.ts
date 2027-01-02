import { NextResponse, type NextRequest } from "next/server";

import { getWebSecurityHeaders } from "@/lib/security/web-headers";

export function proxy(request: NextRequest) {
  const response = NextResponse.next();
  response.headers.set("X-Rearvy-Web", "1");

  if (process.env.NEXT_PUBLIC_DESKTOP_BUILD === "true") {
    return response;
  }

  // Partner workspace documents set the CSP for the selected embed origin.
  if (["/api/partner-apps/web", "/api/partner-apps/desktop"].includes(request.nextUrl.pathname)) return response;
  const headers = getWebSecurityHeaders({
    isDevelopment: process.env.NODE_ENV === "development",
    isSocialApp: request.nextUrl.pathname === "/glims" || request.nextUrl.pathname.startsWith("/glims/"),
  });

  for (const [key, value] of Object.entries(headers)) {
    response.headers.set(key, value);
  }

  // The dedicated Glims handoff must retain an allowlisted cross-origin opener.
  // Credentials are delivered only after origin, window and state validation.
  if (request.nextUrl.pathname === '/glims-auth') {
    response.headers.set('Cross-Origin-Opener-Policy', 'unsafe-none');
    response.headers.set('Referrer-Policy', 'no-referrer');
    response.headers.set('Cache-Control', 'no-store');
  }

  return response;
}

export const config = {
  // The authenticated export route handles its own upload limit and cache headers.
  // Avoid buffering large video bodies a second time in the Next proxy.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/motion/exports$).*)"],
};
