"use strict";

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

/**
 * Detects a live meeting on Windows.
 *
 * "A meeting app is open" is not a meeting: Zoom or Teams sit in the tray all
 * day. A call is live when a meeting app, or a browser showing a meeting site,
 * is using the microphone right now. Windows records that per application in
 * the CapabilityAccessManager consent store: an app that is currently
 * capturing has `LastUsedTimeStop` equal to 0. That signal is read with one
 * cheap `reg query`; window titles are only read once something is capturing,
 * and only to tell a browser call from a browser doing something else.
 */

const MIC_KEY =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";

/** Native apps whose microphone use means a call. Packaged apps match by package family name. */
const MEETING_APPS = [
  { exe: /^zoom(\.exe)?$/i, name: "Zoom" },
  { exe: /^(ms-teams|teams|msteams)(\.exe)?(_.*)?$/i, name: "Microsoft Teams" },
  { exe: /^(webex|ciscocollabhost|atmgr|webexhost)(\.exe)?$/i, name: "Webex" },
  { exe: /^skype(\.exe)?$/i, name: "Skype" },
  { exe: /^slack(\.exe)?$/i, name: "Slack huddle" },
  { exe: /^discord(\.exe)?$/i, name: "Discord call" },
  { exe: /^(gotomeeting|g2mcomm|g2mlauncher)(\.exe)?$/i, name: "GoToMeeting" },
  { exe: /^(bluejeans|bluejeans-v2)(\.exe)?$/i, name: "BlueJeans" },
  { exe: /^whatsapp(\.exe)?(_.*)?$/i, name: "WhatsApp call" },
  { exe: /^telegram(\.exe)?$/i, name: "Telegram call" },
  { exe: /^(lark|feishu|dingtalk|wechat)(\.exe)?$/i, name: "Video call" },
];

const BROWSERS = /^(chrome|msedge|firefox|brave|opera|opera_gx|vivaldi|arc|iexplore|chromium|comet)(\.exe)?$/i;

/** Window titles of meeting sites. Matched against a browser window's title. */
const MEETING_SITES = [
  { title: /\bmeet\.google\.com\b|\bgoogle meet\b|^meet\s[-–]\s|\smeet\s[-–]\s/i, name: "Google Meet" },
  { title: /\bzoom\b.*\b(meeting|webinar)\b|\bzoom\.us\b|\bzoom workplace\b/i, name: "Zoom" },
  { title: /\bmicrosoft teams\b|\bteams\.(microsoft|live)\.com\b/i, name: "Microsoft Teams" },
  { title: /\bwebex\b/i, name: "Webex" },
  { title: /\bwhereby\b/i, name: "Whereby" },
  { title: /\bjitsi\b/i, name: "Jitsi" },
  { title: /\bgoto\s?meeting\b/i, name: "GoToMeeting" },
  { title: /\bbluejeans\b/i, name: "BlueJeans" },
  { title: /\b(around|riverside|streamyard|zencastr|squadcast|daily\.co|huddle01)\b/i, name: "Online meeting" },
  { title: /\bslack\b.*\bhuddle\b/i, name: "Slack huddle" },
  { title: /\bdiscord\b.*\b(voice|call)\b/i, name: "Discord call" },
];

/**
 * Titles that only a live meeting tab has (a lobby or marketing page does not).
 * Used when the microphone is muted or not yet open, so a browser meeting is
 * still noticed.
 */
const LIVE_MEETING_TITLES = [
  { title: /\bzoom\b.*\bmeeting\b|\bzoom\.us\/(wc|j)\b/i, name: "Zoom" },
  { title: /^meet\s[-–]\s[a-z]{3}-[a-z]{4}-[a-z]{3}\b|\bmeet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}/i, name: "Google Meet" },
];

const BROWSER_IMAGES = ["chrome", "msedge", "firefox", "brave", "opera", "opera_gx", "vivaldi", "arc", "chromium", "comet"];
const TITLE_SCAN_MS = 20_000;

function exeBase(value) {
  return path.win32.basename(String(value || "")).trim();
}

/**
 * Executables currently capturing the microphone, from `reg query /s` output.
 * Non-packaged apps are keyed by their path with `\` written as `#`; packaged
 * apps are keyed by package family name, which is returned as is.
 */
function parseMicrophoneUsers(output) {
  const users = new Set();
  let current = null;
  for (const raw of String(output || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^HKEY_/i.test(line)) {
      const parts = line.split("\\");
      const leaf = parts[parts.length - 1] || "";
      current =
        leaf.toLowerCase() === "nonpackaged" || leaf.toLowerCase() === "microphone" ? null : leaf;
      continue;
    }
    const match = /^LastUsedTimeStop\s+REG_QWORD\s+(0x[0-9a-f]+)/i.exec(line);
    if (match && current && BigInt(match[1]) === 0n) {
      users.add(current.includes("#") ? exeBase(current.replace(/#/g, "\\")) : current);
    }
  }
  return [...users];
}

/** Window titles per image name from `tasklist /v /fo csv /nh` output. */
function parseTasklistTitles(output) {
  const titles = new Map();
  for (const raw of String(output || "").split(/\r?\n/)) {
    const cells = raw.match(/"((?:[^"]|"")*)"/g);
    if (!cells || cells.length < 9) continue;
    const clean = (cell) => cell.slice(1, -1).replace(/""/g, '"');
    const image = clean(cells[0]).toLowerCase();
    const title = clean(cells[cells.length - 1]);
    if (!title || title === "N/A") continue;
    const list = titles.get(image) || [];
    list.push(title);
    titles.set(image, list);
  }
  return titles;
}

/**
 * Decides whether a snapshot is a live meeting.
 * `micUsers` are executables capturing audio, `titles` maps image name to window
 * titles, and `ownExes` are Rearvy's own executables (dictation and the
 * notetaker itself capture the microphone and must never count).
 */
function detectMeeting({ micUsers = [], titles = new Map(), ownExes = [] } = {}) {
  const own = new Set(ownExes.map((value) => exeBase(value).toLowerCase()));
  for (const user of micUsers) {
    const base = exeBase(user);
    if (own.has(base.toLowerCase()) || /^rearvy/i.test(base)) continue;
    const app = MEETING_APPS.find((candidate) => candidate.exe.test(base));
    if (app) return { key: `app:${app.name}`, app: app.name, process: base, kind: "app" };
    if (BROWSERS.test(base)) {
      for (const title of titles.get(base.toLowerCase()) || []) {
        const site = MEETING_SITES.find((candidate) => candidate.title.test(title));
        if (site) return { key: `web:${site.name}`, app: site.name, process: base, kind: "web", title };
      }
    }
  }
  return null;
}

/** A browser window whose title is a live meeting, regardless of the microphone. */
function detectMeetingByTitle({ titles = new Map() } = {}) {
  for (const [image, list] of titles) {
    for (const title of list) {
      const site = LIVE_MEETING_TITLES.find((candidate) => candidate.title.test(title));
      if (site) return { key: `web:${site.name}`, app: site.name, process: image, kind: "web", title };
    }
  }
  return null;
}

/** "image|title" lines from lib/window-titles.ps1, as a map of image name to titles. */
function parseWindowTitleLines(output) {
  const titles = new Map();
  for (const raw of String(output || "").split(/\r?\n/)) {
    const separator = raw.indexOf("|");
    if (separator <= 0) continue;
    const image = raw.slice(0, separator).trim().toLowerCase();
    const title = raw.slice(separator + 1).trim();
    if (!image || !title) continue;
    const list = titles.get(image) || [];
    list.push(title);
    titles.set(image, list);
  }
  return titles;
}

function titlesScriptPath() {
  // A child PowerShell process cannot read a script from Electron's app.asar;
  // electron-builder unpacks this file for packaged Windows builds.
  const unpacked = process.resourcesPath
    ? path.join(process.resourcesPath, "app.asar.unpacked", "lib", "window-titles.ps1")
    : null;
  if (unpacked && fs.existsSync(unpacked)) return unpacked;
  return path.join(__dirname, "window-titles.ps1");
}

function run(file, args, timeout = 6000) {
  return new Promise((resolve) => {
    execFile(file, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout) => {
      resolve(error && !stdout ? "" : String(stdout || ""));
    });
  });
}

/** One Windows probe. Resolves to the detected meeting or null; never throws. */
async function probeWindows(ownExes) {
  if (process.platform !== "win32") return null;
  const viaMicrophone = await probeMicrophone(ownExes);
  if (viaMicrophone) return viaMicrophone;
  return probeBrowserTitles();
}

let lastTitleScan = 0;
let lastTitleMeeting = null;

/** Throttled: reading window titles starts PowerShell, so it runs at most every 20 seconds. */
async function probeBrowserTitles() {
  if (Date.now() - lastTitleScan < TITLE_SCAN_MS) return lastTitleMeeting;
  lastTitleScan = Date.now();
  const titles = parseWindowTitleLines(
    await run(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", titlesScriptPath(), ...BROWSER_IMAGES],
      10000
    )
  );
  lastTitleMeeting = detectMeetingByTitle({ titles });
  return lastTitleMeeting;
}

async function probeMicrophone(ownExes) {
  const micUsers = parseMicrophoneUsers(await run("reg.exe", ["query", MIC_KEY, "/s"]));
  if (micUsers.length === 0) return null;
  // An unfiltered "tasklist /v" can hang for minutes when any window is not
  // responding, so titles are read only for the browsers that are capturing.
  const browsers = [...new Set(micUsers.map(exeBase).filter((user) => BROWSERS.test(user)).map((user) => user.toLowerCase()))];
  // Every window of the browser is read, not just the one tasklist reports: a
  // Picture-in-Picture video would otherwise hide the title of the meeting tab.
  let titles = new Map();
  if (browsers.length > 0) {
    titles = parseWindowTitleLines(
      await run(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", titlesScriptPath(), ...browsers],
        10000
      )
    );
    if (titles.size === 0) {
      const outputs = await Promise.all(
        browsers.map((image) => run("tasklist.exe", ["/v", "/fo", "csv", "/nh", "/fi", `imagename eq ${image}`], 8000))
      );
      for (const output of outputs) {
        for (const [image, list] of parseTasklistTitles(output)) titles.set(image, [...(titles.get(image) || []), ...list]);
      }
    }
  }
  return detectMeeting({ micUsers, titles, ownExes });
}

/**
 * Polls for meetings and reports transitions. A meeting counts as ended only
 * after it has been absent for `endGraceProbes` probes, because the microphone
 * flag flickers when a call reconnects. Snoozing silences a meeting's prompt
 * but does not stop its tracking.
 */
function createMeetingMonitor({
  probe,
  onDetected,
  onEnded,
  onError = () => undefined,
  intervalMs = 8000,
  endGraceProbes = 3,
  now = () => Date.now(),
  setTimer = setInterval,
  clearTimer = clearInterval,
}) {
  let timer = null;
  let active = null;
  let missing = 0;
  let snoozedUntil = 0;
  let busy = false;

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const meeting = await probe();
      if (meeting) {
        missing = 0;
        if (!active || active.key !== meeting.key) {
          active = { ...meeting, startedAt: now(), prompted: false };
        }
        if (!active.prompted && now() >= snoozedUntil) {
          active.prompted = true;
          onDetected(active);
        }
      } else if (active) {
        missing += 1;
        if (missing >= endGraceProbes) {
          const ended = active;
          active = null;
          missing = 0;
          onEnded(ended);
        }
      }
    } catch (error) {
      // A failed probe is treated as "no change"; the next tick tries again.
      onError(error);
    } finally {
      busy = false;
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setTimer(() => void tick(), intervalMs);
      void tick();
    },
    stop() {
      if (timer) clearTimer(timer);
      timer = null;
      active = null;
      missing = 0;
    },
    /** Silences the prompt for this long; the same meeting prompts again afterwards. */
    snooze(ms) {
      snoozedUntil = now() + ms;
      if (active) active.prompted = false;
    },
    /** Marks the current meeting as handled so it is not prompted again. */
    dismiss() {
      if (active) active.prompted = true;
    },
    current: () => active,
    tick,
  };
}

module.exports = {
  MEETING_APPS,
  MEETING_SITES,
  createMeetingMonitor,
  detectMeeting,
  detectMeetingByTitle,
  parseMicrophoneUsers,
  parseTasklistTitles,
  parseWindowTitleLines,
  probeWindows,
};
