import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { getWebSecurityHeaders } from "./src/lib/security/web-headers";
import { getDesktopCloudServiceRewrites } from "./src/lib/desktop/cloud-service-routes";

import { getGlimpseRewrites } from "./src/lib/glimpse-routes";

const websiteRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(websiteRoot, "..");
const isVercelBuild =
  process.env.VERCEL === "1" || process.env.VERCEL === "true";
const isDesktopBuild =
  process.env.NEXT_PUBLIC_DESKTOP_BUILD === "true" && !isVercelBuild;
const isCloudflareBuild = process.env.OPEN_NEXT_BUILD === "true";
const isCloudRunBuild = process.env.REARVY_CLOUD_RUN_BUILD === "1";

const nextConfig: NextConfig = {
  devIndicators: false,
  allowedDevOrigins: [
    "127.0.0.1",
    "127.0.0.1:*",
    "localhost",
    "localhost:*",
  ],
  output: isDesktopBuild || isCloudflareBuild || isCloudRunBuild ? "standalone" : undefined,
  experimental: {
    esmExternals: true,
    // Hosted vision may spend more than the default 30 seconds processing a frame
    // before the chat worker sends response headers.
    ...(isDesktopBuild ? { proxyTimeout: 90_000 } : {}),
  },
  productionBrowserSourceMaps: false,
  outputFileTracingRoot: isVercelBuild ? repoRoot : websiteRoot,
  turbopack: {
    root: isVercelBuild ? repoRoot : websiteRoot,
  },
  serverExternalPackages: [
    "pdfjs-dist",
    "@napi-rs/canvas",
    "firebase-admin",
    "xlsx",
    "@browserbasehq/sdk",
    "@browserbasehq/stagehand",
  ],
  async headers() {
    const rearvyHeader = {
      key: "X-Rearvy-Web",
      value: "1",
    };

    if (isDesktopBuild) {
      return [
        {
          source: "/:path*",
          headers: [rearvyHeader],
        },
      ];
    }

    const securityHeaders = getWebSecurityHeaders({
      isDevelopment: process.env.NODE_ENV === "development",
    });
    return [
      {
        source: "/downloads/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store",
          },
        ],
      },
      {
        source: "/data-delete",
        headers: [
          {
            key: "X-Robots-Tag",
            value: "noindex, nofollow",
          },
        ],
      },
      {
        source: "/((?!api/partner-apps/(?:web|desktop)$).*)",
        headers: [
          rearvyHeader,
          ...Object.entries(securityHeaders).map(([key, value]) => ({ key, value })),
        ],
      },
      {
        source: "/glims/:path*",
        headers: Object.entries(getWebSecurityHeaders({
          isDevelopment: process.env.NODE_ENV === "development",
          isSocialApp: true,
        })).map(([key, value]) => ({ key, value })),
      },
    ];
  },
  async redirects() {
    // Keep previously shared links useful after their page implementations
    // were retired. Apply these to packaged desktop and hosted builds alike.
    const retiredPages = [
      { source: "/creative-studio", destination: "/chat/new", permanent: false },
      { source: "/marketplace", destination: "/chat/new", permanent: false },
      { source: "/terminal", destination: "/chat/new", permanent: false },
      { source: "/business/claim", destination: "/login", permanent: false },
      { source: "/business/register", destination: "/login", permanent: false },
      { source: "/business/signup", destination: "/login", permanent: false },
      { source: "/mingle", destination: "/glims", permanent: false },
    ];
    if (isDesktopBuild) {
      return retiredPages;
    }

    const electronUserAgent = {
      type: "header" as const,
      key: "user-agent",
      value: ".*Electron.*",
    };
    const blockedDesktopPaths = [
      "/",
      "/home",
      "/403",
      "/blog/:path*",
      "/contact/:path*",
      "/download/:path*",
      "/privacy/:path*",
      "/terms/:path*",
      "/privacy-policy/:path*",
      "/report-issue/:path*",
      "/data-delete/:path*",
    ];

    return [
      ...retiredPages,
      { source: "/glimpse/:path*", destination: "/glims/:path*", permanent: false },
      // The connector console was removed; publishing lives in the business
      // dashboard now. Redirecting here resolves before the authenticated
      // dashboard layout mounts, so an old link lands on the business
      // dashboard (and its own sign-in) rather than the generic workspace
      // login. Desktop builds return early above and are covered by the
      // `redirect()` in the route itself.
      {
        source: "/developer/connectors",
        destination: "/business/dashboard",
        permanent: false,
      },
      ...blockedDesktopPaths.map((source) => ({
        source,
        destination: "/login",
        permanent: false,
        has: [electronUserAgent],
      })),
    ];
  },
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "static-files.saasbrowser.com",
      },
      {
        protocol: "https",
        hostname: "api.producthunt.com",
      },
      {
        protocol: "https",
        hostname: "staticmap.openstreetmap.de",
      },
    ],
  },
  outputFileTracingExcludes: {
    "*": [
      "next.config.ts",
      ".agents",
      ".claude",
      ".codebuddy",
      ".commandcode",
      ".continue",
      ".crush",
      ".factory",
      ".goose",
      ".junie",
      ".kilocode",
      ".kiro",
      ".kode",
      ".mcpjam",
      ".mempalace-runtime",
      ".mux",
      ".neovate",
      ".openhands",
      ".pi",
      ".pochi",
      ".qoder",
      ".qwen",
      ".roo",
      ".trae",
      ".windsurf",
      ".zencoder",
      "desktop-release",
      "desktop-release/**",
      "public/chat-attachments",
      "public/chat-attachments/**",
      "public/downloads",
      "public/downloads/**",
      "website/public/chat-attachments",
      "website/public/chat-attachments/**",
      "website/public/downloads",
      "website/public/downloads/**",
      "release",
    ],
  },
  outputFileTracingIncludes: {
    "/api/motion/exports": [
      "scripts/motion-renderer.cjs",
      "scripts/motion-publish.cjs",
      "scripts/generated/motion-renderer.js",
    ],
    "*": [
      "node_modules/jose/dist/browser/**/*",
      "node_modules/jsonwebtoken/node_modules/semver/**/*",
    ],
    // Web API calls run API Anything's dist/execute.js in a child process, so no
    // import shows the tracer these files; list the package and what it loads.
    "/api/**/*": [
      "node_modules/api-anything/dist/**/*",
      "node_modules/api-anything/sites/**/*",
      "node_modules/api-anything/package.json",
      "node_modules/api-anything/node_modules/**/*",
      "node_modules/playwright-core/**/*",
      "node_modules/node-html-parser/**/*",
      "node_modules/css-select/**/*",
      "node_modules/css-what/**/*",
      "node_modules/domhandler/**/*",
      "node_modules/domutils/**/*",
      "node_modules/dom-serializer/**/*",
      "node_modules/domelementtype/**/*",
      "node_modules/nth-check/**/*",
      "node_modules/boolbase/**/*",
      "node_modules/entities/**/*",
      "node_modules/tldts/**/*",
      "node_modules/tldts-core/**/*",
    ],
  },
  async rewrites() {
    const glimpse = getGlimpseRewrites(process.env.GLIMS_WEB_ORIGIN);

    if (isDesktopBuild) {
      // These must run before the bundled API files. The installer contains
      // no provider or Firebase Admin credentials, and must not invoke those
      // local copies instead of the authenticated hosted services.
      return {
        beforeFiles: [...getDesktopCloudServiceRewrites(), ...glimpse.beforeFiles],
        afterFiles: [],
        fallback: glimpse.fallback,
      };
    }

    return {
      beforeFiles: glimpse.beforeFiles,
      afterFiles: [{
        source: "/__/auth/:path*",
        destination: "https://demo-rearvy-dev.firebaseapp.com/__/auth/:path*",
      }],
      fallback: glimpse.fallback,
    };
  },
};

export default nextConfig;
