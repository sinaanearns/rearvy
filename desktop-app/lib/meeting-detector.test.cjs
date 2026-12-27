"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createMeetingMonitor,
  detectMeeting,
  parseMicrophoneUsers,
  parseTasklistTitles,
  parseWindowTitleLines,
} = require("./meeting-detector.cjs");

const BASE = "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";
const REG = [
  BASE,
  "    Value    REG_SZ    Allow",
  "",
  `${BASE}\\NonPackaged`,
  "",
  `${BASE}\\NonPackaged\\C:#Users#me#AppData#Roaming#Zoom#bin#Zoom.exe`,
  "    LastUsedTimeStart    REG_QWORD    0x1dc9a1b2c3d4e5f",
  "    LastUsedTimeStop    REG_QWORD    0x0",
  "",
  `${BASE}\\NonPackaged\\C:#Program Files#Google#Chrome#Application#chrome.exe`,
  "    LastUsedTimeStart    REG_QWORD    0x1dc9a1b2c3d4e5f",
  "    LastUsedTimeStop    REG_QWORD    0x1dc9a1b2c3d9999",
  "",
  `${BASE}\\MSTeams_8wekyb3d8bbwe`,
  "    LastUsedTimeStart    REG_QWORD    0x1dc9a1b2c3d4e5f",
  "    LastUsedTimeStop    REG_QWORD    0x0",
].join("\r\n");

test("only applications whose microphone use has not stopped are reported", () => {
  assert.deepEqual(parseMicrophoneUsers(REG).sort(), ["MSTeams_8wekyb3d8bbwe", "Zoom.exe"].sort());
});

test("window titles are grouped by image name", () => {
  const csv = [
    '"chrome.exe","1234","Console","1","200,000 K","Running","me","0:01:00","Standup - Google Meet - Google Chrome"',
    '"chrome.exe","1235","Console","1","10,000 K","Running","me","0:00:10","N/A"',
    '"notepad.exe","5","Console","1","1,000 K","Running","me","0:00:01","notes.txt - Notepad"',
  ].join("\r\n");
  const titles = parseTasklistTitles(csv);
  assert.deepEqual(titles.get("chrome.exe"), ["Standup - Google Meet - Google Chrome"]);
  assert.deepEqual(titles.get("notepad.exe"), ["notes.txt - Notepad"]);
});

test("a native meeting app capturing audio is a meeting, including packaged Teams", () => {
  assert.equal(detectMeeting({ micUsers: ["Zoom.exe"] }).app, "Zoom");
  assert.equal(detectMeeting({ micUsers: ["MSTeams_8wekyb3d8bbwe"] }).app, "Microsoft Teams");
});

test("a browser is a meeting only when its window is a meeting site", () => {
  const meet = new Map([["chrome.exe", ["Weekly sync - Google Meet - Google Chrome"]]]);
  assert.equal(detectMeeting({ micUsers: ["chrome.exe"], titles: meet }).app, "Google Meet");
  const other = new Map([["chrome.exe", ["Voice typing - Docs - Google Chrome"]]]);
  assert.equal(detectMeeting({ micUsers: ["chrome.exe"], titles: other }), null);
  assert.equal(detectMeeting({ micUsers: ["chrome.exe"] }), null);
});

test("Rearvy's own microphone use never counts, so dictation and recording do not re-prompt", () => {
  assert.equal(detectMeeting({ micUsers: ["Rearvy.exe"] }), null);
  assert.equal(detectMeeting({ micUsers: ["Zoom.exe"], ownExes: ["C:\\x\\Zoom.exe"] }), null);
});

test("unrelated capture, such as a recorder, is ignored", () => {
  assert.equal(detectMeeting({ micUsers: ["obs64.exe"] }), null);
});

function harness(sequence) {
  let index = 0;
  let clock = 0;
  const events = [];
  const monitor = createMeetingMonitor({
    probe: async () => sequence[Math.min(index++, sequence.length - 1)],
    onDetected: (meeting) => events.push(["detected", meeting.key]),
    onEnded: (meeting) => events.push(["ended", meeting.key]),
    now: () => clock,
    setTimer: () => 1,
    clearTimer: () => undefined,
    endGraceProbes: 2,
  });
  return { monitor, events, advance: (ms) => { clock += ms; } };
}

const ZOOM = { key: "app:Zoom", app: "Zoom" };

test("a meeting is announced once, and ends only after the grace period", async () => {
  const { monitor, events } = harness([ZOOM, ZOOM, null, ZOOM, null, null]);
  for (let i = 0; i < 6; i += 1) await monitor.tick();
  assert.deepEqual(events, [["detected", "app:Zoom"], ["ended", "app:Zoom"]]);
});

test("snoozing silences the prompt until it expires", async () => {
  const { monitor, events, advance } = harness([ZOOM]);
  monitor.snooze(120_000);
  await monitor.tick();
  assert.deepEqual(events, []);
  advance(121_000);
  await monitor.tick();
  assert.deepEqual(events, [["detected", "app:Zoom"]]);
});

test("a dismissed meeting is not prompted again", async () => {
  const { monitor, events } = harness([ZOOM]);
  await monitor.tick();
  monitor.dismiss();
  await monitor.tick();
  await monitor.tick();
  assert.equal(events.length, 1);
});

test("reads every window of a browser, so Picture-in-Picture cannot hide the meeting tab", () => {
  const titles = parseWindowTitleLines("opera.exe|Picture in Picture\r\nopera.exe|Mohammed Sinaan's Zoom Meeting - Opera\r\nbad line\r\n|no image\r\n");
  assert.deepEqual(titles.get("opera.exe"), ["Picture in Picture", "Mohammed Sinaan's Zoom Meeting - Opera"]);
  const meeting = detectMeeting({ micUsers: ["opera.exe"], titles });
  assert.equal(meeting.app, "Zoom");
  assert.equal(meeting.kind, "web");
});

test("a browser Zoom or Meet meeting is noticed by its title even when the microphone is muted", () => {
  const { detectMeetingByTitle } = require("./meeting-detector.cjs");
  const zoom = detectMeetingByTitle({ titles: new Map([["opera", ["Mohammed Sinaan's Zoom Meeting - Opera GX"]]]) });
  assert.equal(zoom?.app, "Zoom");
  assert.equal(zoom?.key, "web:Zoom");
  const meet = detectMeetingByTitle({ titles: new Map([["chrome", ["Meet - abc-defg-hij - Google Chrome"]]]) });
  assert.equal(meet?.app, "Google Meet");
  assert.equal(detectMeetingByTitle({ titles: new Map([["opera", ["Zoom Workplace - Pricing"]]]) }), null);
  assert.equal(detectMeetingByTitle({ titles: new Map([["chrome", ["YouTube - Zoom tips"]]]) }), null);
});
