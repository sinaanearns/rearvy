import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import { getGlimpseRewrites } from "../glimpse-routes";
import { getDesktopCloudServiceRewrites } from "./cloud-service-routes";

const routes = getDesktopCloudServiceRewrites();
const matchingRoute = (pathname: string) => routes.find((route) => getPathMatch(route.source)(pathname));

test("chat roster shares Android's hosted endpoint without replacing local Employees", () => {
  assert.equal(matchingRoute("/api/manpower")?.destination,
    "https://rearvy-chat.sinaan030.workers.dev/api/manpower");
  assert.equal(matchingRoute("/api/chat/employees")?.destination,
    "https://rearvy-chat.sinaan030.workers.dev/api/work/coworkers");
  assert.equal(matchingRoute("/api/work/coworkers"), undefined);
});

test("packaged chat, voice, account connections, and reminder operations use the pinned backend", () => {
  for (const pathname of [
    "/api/audio/transcribe", "/api/audio/voice-agent-token", "/api/chat",
    "/api/dashboard/projects", "/api/assistant/alerts", "/api/integrations/connected", "/api/integrations/claude",
    "/api/dashboard/chats", "/api/dashboard/chats/saved-chat",
    "/api/ai/enhance-prompt", "/api/ai/usage", "/api/chat/voice-notes/chat-1/message-1", "/api/reminders", "/api/reminders/reminder-1",
    "/api/integrations/gmail/connect", "/api/connectors/connections", "/api/apps/app-1",
    "/api/cloud-computer/sessions", "/api/cloud-computer/sessions/cc_123/commands",
    "/api/browser/sessions/cc_123",
    "/api/glims/ai", "/api/glims/auth/rearvy",
    "/api/web-apis/desktop/jobs",
  ]) {
    const route = matchingRoute(pathname);
    assert.ok(route, `${pathname} must use the hosted service`);
    const usesEdge = pathname.startsWith("/api/cloud-computer/") || pathname.startsWith("/api/browser/sessions/cc_") || ["/api/integrations/gmail/connect", "/api/chat", "/api/ai/usage", "/api/dashboard/projects", "/api/assistant/alerts", "/api/integrations/connected", "/api/integrations/claude"].includes(pathname) ||
      pathname.startsWith("/api/dashboard/chats") || pathname.startsWith("/api/chat/voice-notes/");
    assert.equal(new URL(route.destination).origin, usesEdge ? "https://rearvy-chat.sinaan030.workers.dev" : "https://www.rearvy.com");
  }
});

test("native and local filesystem APIs and lookalike paths are not redirected", () => {
  for (const pathname of [
    "/api/local/files", "/api/memory", "/api/browser", "/api/desktop/workspace",
    "/api/browser/sessions/local_123",
    "/api/computer-use", "/api/chatter", "/api/audio-other/transcribe", "/api/dashboard/chats-other",
    "/api/integrations-other/gmail", "/api/ai/usage-other", "/desktop-setup", "/dictation-overlay",
  ]) assert.equal(matchingRoute(pathname), undefined, `${pathname} must stay local`);
});

test("the installed config overrides bundled API files; web and cloud builds do not proxy back to themselves", () => {
  const websiteRoot = path.resolve(import.meta.dirname, "../../..");
  for (const scenario of [
    { desktop: "true", vercel: "", hosted: true },
    { desktop: "", vercel: "", hosted: false },
    { desktop: "true", vercel: "1", hosted: false },
  ]) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "-e", `
      (async () => {
        const loaded = await import('./next.config.ts');
        const config = loaded.default.default ?? loaded.default;
        console.log(JSON.stringify(await config.rewrites()));
      })().catch(error => { console.error(error); process.exitCode = 1; });
    `], {
      cwd: websiteRoot,
      env: { ...process.env, NEXT_PUBLIC_DESKTOP_BUILD: scenario.desktop, VERCEL: scenario.vercel },
      encoding: "utf8", timeout: 15_000,
    });
    assert.equal(result.status, 0, result.stderr);
    const rewrites = JSON.parse(result.stdout.trim());
    if (scenario.hosted) {
      const glimpse = getGlimpseRewrites(process.env.GLIMS_WEB_ORIGIN);
      assert.deepEqual(rewrites.beforeFiles, [...routes, ...glimpse.beforeFiles]);
      assert.deepEqual(rewrites.afterFiles, []);
      assert.deepEqual(rewrites.fallback, glimpse.fallback);
    } else {
      assert.deepEqual(rewrites.afterFiles, [{
        source: "/__/auth/:path*",
        destination: "https://demo-rearvy-dev.firebaseapp.com/__/auth/:path*",
      }]);
      const webRoutes = [...rewrites.beforeFiles, ...rewrites.afterFiles, ...rewrites.fallback];
      assert.ok(webRoutes.every((route: { destination: string }) => !route.destination.startsWith("https://www.rearvy.com/api/")));
    }
  }
});

test("all chat integrations resolve before the static website fallback", () => {
  for (const name of ["google-drive","google-analytics","youtube","excel","github","linkedin","instagram",
    "facebook","slack","notion","shopify","stripe","razorpay","gmail","google-calendar"]) {
    const path="/api/integrations/"+name+"/connect";
    assert.equal(matchingRoute(path)?.destination,"https://rearvy-chat.sinaan030.workers.dev"+path);
  }
});
