import assert from "node:assert/strict";
import test from "node:test";
import { microphoneConstraints, microphoneFailure, needsMicrophoneRecovery } from "./microphone";

test("selected microphone constraints preserve voice processing and never silently select a different device", () => {
  assert.deepEqual(microphoneConstraints("usb-input", { echoCancellation: true }), { echoCancellation: true, deviceId: { exact: "usb-input" } });
  assert.deepEqual(microphoneConstraints("", { channelCount: 1 }), { channelCount: 1 });
});

test("missing, blocked, busy, and disconnected microphone failures offer an actionable fix", () => {
  assert.match(microphoneFailure(new DOMException("", "NotAllowedError")), /system’s microphone settings/);
  assert.match(microphoneFailure(new DOMException("", "NotFoundError")), /Connect one/);
  assert.match(microphoneFailure(new DOMException("", "NotReadableError")), /busy/);
  assert.match(microphoneFailure(new DOMException("", "OverconstrainedError")), /Choose another/);
  assert.equal(needsMicrophoneRecovery("No speech was detected."), true);
  assert.equal(needsMicrophoneRecovery("Allow screen context in Rearvy voice setup."), false);
  assert.equal(needsMicrophoneRecovery("Could not update your calendar."), false);
});
