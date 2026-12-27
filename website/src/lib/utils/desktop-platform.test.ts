import assert from "node:assert/strict";
import test from "node:test";

import { detectVisitorPlatform, getDownloadOffer } from "./desktop-platform";

const userAgents = {
  windowsChrome:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
  windowsFirefox:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
  iPhone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36",
  chromeOs:
    "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
  linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0",
};

const installerUrls = {
  windows: "https://downloads.example.com/RearvyUserSetup-x64.exe",
  mac: "https://downloads.example.com/Rearvy-mac-universal.dmg",
};

test("detectVisitorPlatform reads desktop user agents", () => {
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.windowsChrome }), "windows");
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.windowsFirefox }), "windows");
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.macSafari, maxTouchPoints: 0 }), "mac");
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.linuxFirefox }), "linux");
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.chromeOs }), "chromeos");
});

test("detectVisitorPlatform keeps phones and tablets off the desktop installers", () => {
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.iPhone }), "ios");
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.android }), "android");
  // iPadOS requests desktop sites with a Macintosh user agent.
  assert.equal(detectVisitorPlatform({ userAgent: userAgents.macSafari, maxTouchPoints: 5 }), "ios");
});

test("detectVisitorPlatform prefers User-Agent Client Hints when present", () => {
  assert.equal(
    detectVisitorPlatform({ userAgent: userAgents.linuxFirefox, userAgentDataPlatform: "Windows" }),
    "windows"
  );
  assert.equal(detectVisitorPlatform({ userAgentDataPlatform: "macOS" }), "mac");
  assert.equal(detectVisitorPlatform({ userAgentDataPlatform: "Chrome OS" }), "chromeos");
});

test("detectVisitorPlatform falls back to navigator.platform and then unknown", () => {
  assert.equal(detectVisitorPlatform({ userAgent: "", platform: "Win32" }), "windows");
  assert.equal(detectVisitorPlatform({ userAgent: "", platform: "MacIntel" }), "mac");
  assert.equal(detectVisitorPlatform({ userAgentDataPlatform: "", userAgent: "" }), "unknown");
  assert.equal(detectVisitorPlatform({}), "unknown");
});

test("getDownloadOffer leads with the visitor's desktop installer", () => {
  const windowsOffer = getDownloadOffer("windows", installerUrls);
  assert.equal(windowsOffer.kind, "installer");
  assert.equal(windowsOffer.kind === "installer" && windowsOffer.primary.href, installerUrls.windows);
  assert.equal(windowsOffer.kind === "installer" && windowsOffer.alternate?.label, "macOS");

  const macOffer = getDownloadOffer("mac", installerUrls);
  assert.equal(macOffer.kind === "installer" && macOffer.primary.href, installerUrls.mac);
  assert.equal(macOffer.kind === "installer" && macOffer.alternate?.label, "Windows");
});

test("getDownloadOffer defaults unidentified browsers to Windows", () => {
  const offer = getDownloadOffer("unknown", installerUrls);
  assert.equal(offer.kind === "installer" && offer.primary.platform, "windows");
});

test("getDownloadOffer points platforms without a desktop build to the web app", () => {
  for (const platform of ["linux", "chromeos", "ios", "android"] as const) {
    const offer = getDownloadOffer(platform, installerUrls);
    assert.equal(offer.kind, "web", platform);
    assert.deepEqual(
      offer.kind === "web" && offer.installers.map((installer) => installer.href),
      [installerUrls.windows, installerUrls.mac],
      platform
    );
  }
});

test("getDownloadOffer never links a macOS build that is not published", () => {
  const urls = { windows: installerUrls.windows, mac: null };

  const windowsOffer = getDownloadOffer("windows", urls);
  assert.equal(windowsOffer.kind === "installer" && windowsOffer.alternate, null);

  const macOffer = getDownloadOffer("mac", urls);
  assert.equal(macOffer.kind, "web");
  assert.deepEqual(
    macOffer.kind === "web" && macOffer.installers.map((installer) => installer.href),
    [installerUrls.windows]
  );

  const linuxOffer = getDownloadOffer("linux", urls);
  assert.equal(linuxOffer.kind === "web" && linuxOffer.installers.length, 1);
});
