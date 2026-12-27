import { NextRequest, NextResponse } from "next/server";

import { normalizeSignInSite } from "@/lib/chat/sign-in-request";

export const runtime = "nodejs";

const MAX_BYTES = 200_000;
const WEEK = 60 * 60 * 24 * 7;
const IMAGE_TYPE = /^image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|webp|gif)/;
const ICON_HOST = /(^|\.)(gstatic|google)\.com$/;

async function fetchLogo(domain: string) {
  const upstream = await fetch(
    `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&size=128&url=${encodeURIComponent(`https://${domain}`)}`,
    { signal: AbortSignal.timeout(4_000) }
  );
  const type = upstream.headers.get("content-type") ?? "";
  if (!ICON_HOST.test(new URL(upstream.url).hostname) || !upstream.ok || !IMAGE_TYPE.test(type)) return null;
  const bytes = await upstream.arrayBuffer();
  return bytes.byteLength > 0 && bytes.byteLength <= MAX_BYTES ? { bytes, type } : null;
}

/**
 * A site's logo, fetched by the server so the browser never contacts a third
 * party about which sites you use. The lookup host is fixed and the domain is
 * validated, so this cannot be pointed at anything else. A subdomain with no
 * icon of its own (account.example.com) borrows its parent's.
 */
export async function GET(request: NextRequest) {
  const domain = normalizeSignInSite(request.nextUrl.searchParams.get("domain"));
  if (!domain) return new NextResponse(null, { status: 400 });

  const labels = domain.split(".");
  const candidates = labels.length > 2 ? [domain, labels.slice(-2).join(".")] : [domain];

  try {
    for (const candidate of candidates) {
      const logo = await fetchLogo(candidate);
      if (logo) {
        return new NextResponse(logo.bytes, {
          headers: { "Content-Type": logo.type, "Cache-Control": `public, max-age=${WEEK}, immutable`, "X-Content-Type-Options": "nosniff" },
        });
      }
    }
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": "public, max-age=3600" } });
  } catch {
    return new NextResponse(null, { status: 404, headers: { "Cache-Control": "public, max-age=60" } });
  }
}
