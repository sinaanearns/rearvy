import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { rearvyServiceWorkerUrl } from "./rearvy-service-worker-url";
import { getWebSecurityHeaders } from "@/lib/security/web-headers";

const script = readFileSync(new URL("../../../public/rearvy-sw.js", import.meta.url), "utf8");
const ORIGIN = "https://rearvy.example";
type WorkerPayload = { data?: Record<string, string>; notification?: Record<string, string> };
type ClickEvent = {
  notification: { data: { href: string }; close: () => void };
  waitUntil: (promise: Promise<unknown>) => void;
};

function worker(clientUrls: string[] = []) {
  let background: (payload: WorkerPayload) => Promise<unknown> | undefined = () => undefined;
  const handlers = new Map<string, (event: ClickEvent) => void>();
  const displayed: Array<{ title: string; options: { body: string; data: { href: string } } }> = [];
  const opened: string[] = [];
  const navigated: string[] = [];
  runInNewContext(script, {
    URL,
    importScripts: () => {},
    firebase: {
      initializeApp: () => {},
      messaging: () => ({ onBackgroundMessage: (handler: typeof background) => { background = handler; } }),
    },
    self: {
      location: new URL(`${ORIGIN}/rearvy-sw.js?projectId=test&messagingSenderId=123`),
      registration: {
        showNotification: async (title: string, options: { body: string; data: { href: string } }) => {
          displayed.push({ title, options });
        },
      },
      addEventListener: (name: string, handler: (event: ClickEvent) => void) => handlers.set(name, handler),
      clients: {
        matchAll: async () => clientUrls.map((url) => ({
          url,
          navigate: async (href: string) => { navigated.push(href); },
          focus: async () => {},
        })),
        openWindow: async (href: string) => { opened.push(href); },
      },
    },
  });
  return {
    background: (payload: WorkerPayload) => background(payload),
    displayed, opened, navigated,
    click: async (href: string) => {
      let pending: Promise<unknown> | undefined;
      handlers.get("notificationclick")!({
        notification: { data: { href }, close: () => {} },
        waitUntil: (promise) => { pending = promise; },
      });
      await pending;
    },
  };
}

test("PWA and push use the same root-scoped service worker", () => {
  assert.equal(new URL(rearvyServiceWorkerUrl(), ORIGIN).pathname, "/rearvy-sw.js");
});

test("the worker's Firebase imports are allowed by its response security policy", () => {
  const policy = getWebSecurityHeaders({ isDevelopment: false })["Content-Security-Policy"];
  const scriptSources = policy.split(";").find((directive) => directive.trim().startsWith("script-src "))!.trim().split(/\s+/).slice(1);
  const imports = [...script.matchAll(/importScripts\("(https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+)"\)/g)];
  assert.equal(imports.length, 2);
  for (const [, url] of imports) {
    assert.ok(scriptSources.some((source) => source.endsWith("/") && url.startsWith(source)), `${url} is blocked by script-src`);
  }
});

test("the worker displays a work result once and does not redisplay legacy FCM notifications", async () => {
  const browser = worker();
  await browser.background({ data: { title: "Rearvy", body: "Task result", href: "/work/autonomous", alertId: "alert_1" } });
  await browser.background({ notification: { title: "Legacy notification" } });
  assert.equal(browser.displayed.length, 1);
  assert.equal(browser.displayed[0].options.body, "Task result");
  assert.equal(browser.displayed[0].options.data.href, `${ORIGIN}/work/autonomous`);
});

test("notification clicks reuse a Rearvy tab and never navigate to another origin", async () => {
  const browser = worker([`${ORIGIN}/chat`]);
  await browser.click("/work/autonomous");
  assert.deepEqual(browser.navigated, [`${ORIGIN}/work/autonomous`]);
  assert.equal(browser.opened.length, 0);
  await browser.click("https://outside.example/work");
  assert.equal(browser.navigated[1], `${ORIGIN}/chat`);
});

test("a tab with the app origin only in its query is not treated as a Rearvy tab", async () => {
  const browser = worker([`https://outside.example/?next=${ORIGIN}`]);
  await browser.click("//outside.example/work");
  assert.equal(browser.navigated.length, 0);
  assert.deepEqual(browser.opened, [`${ORIGIN}/chat`]);
});
