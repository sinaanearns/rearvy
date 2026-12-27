import assert from "node:assert/strict";
import test from "node:test";

import { detectDeviceCapabilities } from "./device-capabilities";

const standalone = (matches: boolean) => (query: string) => ({ matches: matches && query.includes("standalone") });

test("a modern Android browser has everything, and reports the app installed when standalone", () => {
  const result = detectDeviceCapabilities(
    { userAgent: "Mozilla/5.0 (Linux; Android 14)", share: () => undefined, mediaDevices: { getUserMedia: () => undefined }, geolocation: {}, serviceWorker: {} },
    { matchMedia: standalone(true), Notification: {}, PushManager: {}, File: class {}, isSecureContext: true }
  );
  assert.equal(result.installed, true);
  assert.equal(result.needsManualInstall, false);
  for (const key of ["share", "files", "camera", "microphone", "location", "push"] as const) {
    assert.equal(result[key].supported, true, key);
  }
});

test("iPhone in Safari needs the Home Screen before push, and says so", () => {
  const result = detectDeviceCapabilities(
    { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)", mediaDevices: { getUserMedia: () => undefined }, geolocation: {}, serviceWorker: {} },
    { matchMedia: standalone(false), File: class {}, isSecureContext: true }
  );
  assert.equal(result.installed, false);
  assert.equal(result.needsManualInstall, true);
  assert.equal(result.push.supported, false);
  assert.match(result.push.note ?? "", /Home Screen/);
  assert.equal(result.share.supported, false);
  assert.match(result.share.note ?? "", /Copy/);
});

test("an insecure page loses camera, microphone, location and push but keeps files", () => {
  const result = detectDeviceCapabilities(
    { userAgent: "x", mediaDevices: { getUserMedia: () => undefined }, geolocation: {}, serviceWorker: {} },
    { Notification: {}, PushManager: {}, File: class {}, isSecureContext: false }
  );
  assert.equal(result.camera.supported, false);
  assert.equal(result.microphone.supported, false);
  assert.equal(result.location.supported, false);
  assert.match(result.push.note ?? "", /https/);
  assert.equal(result.files.supported, true);
});

test("a bare environment reports everything unsupported without throwing", () => {
  const result = detectDeviceCapabilities({}, {});
  assert.equal(result.installed, false);
  assert.equal(result.push.supported, false);
  assert.equal(result.camera.supported, false);
});
