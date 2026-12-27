"use strict";

const { execFile, spawn } = require("node:child_process");
const { normalizeArtwork } = require("./island-hub.cjs");

/**
 * "Now playing" for the notch, from the Windows media transport controls that
 * the taskbar and lock screen already use. Windows only, and only after the
 * user allowed it in Rearvy's voice setup: the track title is information about
 * what they listen to. Nothing is stored or sent anywhere.
 *
 * One PowerShell process polls the current session every two seconds and prints
 * a line only when something changed. Play, pause and skip run in a short-lived
 * PowerShell, since they are rare.
 */

const POLL_MS = 1000;
/** The longest side of the cover art sent to the notch, in pixels (it is shown at about 72). */
const ART_MAX_SIDE = 160;
/** Upper bound on the base64 text of one cover; a larger one is dropped rather than sent. */
const ART_MAX_BASE64 = 60_000;
/** The art is re-read for this many polls after a track change, since players often update it a moment late. */
const ART_REFRESH_POLLS = 3;
/** And retried this many polls in total while a track still has none. */
const ART_RETRY_POLLS = 8;
/** A track left paused this long is no longer useful on the notch. */
const PAUSED_VISIBLE_MS = 2 * 60 * 1000;
const MAX_RESTARTS = 3;
const RESTART_DELAY_MS = 5000;
/** A line carries the cover art, so it can be tens of kilobytes. */
const MAX_LINE_CHARS = 131_072;


const PRELUDE = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1'
})[0]
function Await($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  $null = $task.Wait(5000)
  if ($task.IsCompleted) { $task.Result } else { $null }
}
function Get-Manager {
  Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
}
`;

const MONITOR_SCRIPT = `${PRELUDE}
# Cover art is optional: if its types cannot load, the track still shows without it.
$script:artReady = $false
$script:artInfo = ''
try {
  Add-Type -AssemblyName System.Drawing
  $null = [Windows.Storage.Streams.IRandomAccessStreamWithContentType, Windows.Storage.Streams, ContentType = WindowsRuntime]
  # Called through reflection, like AsTask above: PowerShell cannot pick this overload on a Windows Runtime object by itself.
  $script:asStreamForRead = ([System.IO.WindowsRuntimeStreamExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1
  })[0]
  $script:artReady = $true
} catch { $script:artInfo = 'image support unavailable: ' + $_.Exception.Message }
# The track's cover as a small JPEG (base64), or '' when the app offers none. Re-encoding also means only a plain image ever leaves this script.
# $script:artInfo says why there is none, for the app log.
function Get-Art($props) {
  if (-not $script:artReady) { return '' }
  $script:artInfo = ''
  $source = $null; $memory = $null; $image = $null; $canvas = $null; $graphics = $null; $out = $null
  try {
    if (-not $props.Thumbnail) { $script:artInfo = 'the app offers no cover'; return '' }
    $stream = Await ($props.Thumbnail.OpenReadAsync()) ([Windows.Storage.Streams.IRandomAccessStreamWithContentType])
    if (-not $stream) { $script:artInfo = 'the cover could not be opened'; return '' }
    $source = $script:asStreamForRead.Invoke($null, @($stream))
    # Decode from a plain in-memory copy: the image decoder needs a seekable stream that stays open.
    $memory = New-Object System.IO.MemoryStream
    $source.CopyTo($memory)
    $memory.Position = 0
    $image = [System.Drawing.Image]::FromStream($memory)
    $scale = [Math]::Min(1.0, ${ART_MAX_SIDE} / [Math]::Max($image.Width, $image.Height))
    $w = [Math]::Max(1, [int]($image.Width * $scale)); $h = [Math]::Max(1, [int]($image.Height * $scale))
    $canvas = New-Object System.Drawing.Bitmap($w, $h)
    $graphics = [System.Drawing.Graphics]::FromImage($canvas)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.DrawImage($image, 0, 0, $w, $h)
    $out = New-Object System.IO.MemoryStream
    $canvas.Save($out, [System.Drawing.Imaging.ImageFormat]::Jpeg)
    $text = [Convert]::ToBase64String($out.ToArray())
    if ($text.Length -gt ${ART_MAX_BASE64}) { $script:artInfo = 'the cover is too large'; return '' }
    $script:artInfo = 'ok'
    return $text
  } catch { $script:artInfo = 'error: ' + $_.Exception.Message; return '' }
  finally {
    foreach ($item in @($graphics, $canvas, $image, $memory, $source, $out)) { if ($item) { $item.Dispose() } }
  }
}
$manager = Get-Manager
$last = ''
$trackKey = ''
$art = ''
$artInfo = ''
$artPolls = 0
while ($true) {
  $line = '{"state":"none"}'
  try {
    $session = $manager.GetCurrentSession()
    if ($session) {
      $info = $session.GetPlaybackInfo()
      $props = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
      $controls = $info.Controls
      $key = "$($session.SourceAppUserModelId)|$($props.Title)|$($props.Artist)"
      if ($key -ne $trackKey) { $trackKey = $key; $art = ''; $artPolls = 0 }
      if ($artPolls -lt ${ART_REFRESH_POLLS} -or ($art -eq '' -and $artPolls -lt ${ART_RETRY_POLLS})) {
        $artPolls++
        $art = Get-Art $props
        $artInfo = $script:artInfo
      }
      $line = (@{
        state = 'session'
        status = [int]$info.PlaybackStatus
        title = [string]$props.Title
        artist = [string]$props.Artist
        app = [string]$session.SourceAppUserModelId
        canPlayPause = [bool]($controls.IsPlayPauseToggleEnabled)
        canNext = [bool]($controls.IsNextEnabled)
        canPrevious = [bool]($controls.IsPreviousEnabled)
        art = $art
        artInfo = $artInfo
      } | ConvertTo-Json -Compress)
    }
  } catch { $line = '{"state":"none"}'; $trackKey = '' }
  if ($line -ne $last) { [Console]::Out.WriteLine($line); [Console]::Out.Flush(); $last = $line }
  Start-Sleep -Milliseconds ${POLL_MS}
}
`;

function controlScript(method) {
  return `${PRELUDE}
$manager = Get-Manager
$session = $manager.GetCurrentSession()
if ($session) { $null = Await ($session.${method}()) ([bool]) }
`;
}

const CONTROL_METHODS = Object.freeze({
  "play-pause": "TryTogglePlayPauseAsync",
  next: "TrySkipNextAsync",
  previous: "TrySkipPreviousAsync",
});

function encodeCommand(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}

const POWERSHELL_ARGS = ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand"];

/** Parses one monitor line into a normalized session, null for “no session”, or undefined if unusable. */
function parseMediaLine(line) {
  let data;
  try {
    data = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!data || typeof data !== "object") return undefined;
  if (data.state === "none") return null;
  if (data.state !== "session") return undefined;
  const status = Number.isInteger(data.status) ? data.status : -1;
  // 4 = playing, 5 = paused. Closed, opened, changing and stopped are not worth showing.
  if (status !== 4 && status !== 5) return null;
  const title = typeof data.title === "string" ? data.title.trim() : "";
  if (!title) return null;
  return {
    status: status === 4 ? "playing" : "paused",
    title,
    artist: typeof data.artist === "string" ? data.artist.trim() : "",
    app: typeof data.app === "string" ? data.app : "",
    canPlayPause: data.canPlayPause === true,
    canNext: data.canNext === true,
    canPrevious: data.canPrevious === true,
    artInfo: typeof data.artInfo === "string" ? data.artInfo.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 160) : "",
    artwork: typeof data.art === "string" && data.art ? normalizeArtwork(`data:image/jpeg;base64,${data.art}`) : undefined,
  };
}

function createMediaBridge({
  platform = process.platform,
  hub,
  isAllowed,
  getRobot = null,
  spawnProcess = spawn,
  execFileProcess = execFile,
  now = () => Date.now(),
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  log = console,
} = {}) {
  let child = null;
  let buffer = "";
  let restarts = 0;
  let restartTimer = null;
  let pausedSince = null;
  let pausedTimer = null;
  let running = false;
  let loggedArt = "";
  let latestSession = null;

  const supported = platform === "win32";

  function control(action) {
    if (action === "play-pause" && latestSession) {
      publish({
        ...latestSession,
        status: latestSession.status === "paused" ? "playing" : "paused",
      });
    }

    const robot = typeof getRobot === "function" ? getRobot() : getRobot;
    if (robot && typeof robot.keyTap === "function") {
      try {
        if (action === "play-pause") {
          robot.keyTap("audio_play");
          return Promise.resolve({ ok: true });
        }
        if (action === "next") {
          robot.keyTap("audio_next");
          return Promise.resolve({ ok: true });
        }
        if (action === "previous") {
          robot.keyTap("audio_prev");
          return Promise.resolve({ ok: true });
        }
      } catch (err) {
        log.warn?.("[Rearvy] robotjs keyTap failed, falling back to powershell:", err?.message || err);
      }
    }

    const method = CONTROL_METHODS[action];
    if (!method) return Promise.reject(new Error("Unsupported media action."));
    return new Promise((resolve, reject) => {
      execFileProcess(
        "powershell.exe",
        [...POWERSHELL_ARGS, encodeCommand(controlScript(method))],
        { windowsHide: true, timeout: 8000 },
        (error) => (error ? reject(error) : resolve({ ok: true }))
      );
    });
  }

  function publish(session) {
    clearTimer(pausedTimer);
    pausedTimer = null;
    if (!session || !isAllowed()) {
      pausedSince = null;
      latestSession = null;
      hub.clear("media:session");
      return;
    }
    latestSession = session;
    if (session.status === "paused") {
      pausedSince ??= now();
      const remaining = PAUSED_VISIBLE_MS - (now() - pausedSince);
      if (remaining <= 0) {
        hub.clear("media:session");
        return;
      }
      pausedTimer = setTimer(() => hub.clear("media:session"), remaining);
      pausedTimer?.unref?.();
    } else {
      pausedSince = null;
    }
    // One line per change, so a missing cover can be diagnosed from the app's console.
    const artNote = session.artwork ? "ok" : session.artInfo || "";
    const artKey = `${session.title}|${session.artist}|${artNote}`;
    if (artNote && artKey !== loggedArt) {
      loggedArt = artKey;
      log.info?.(`[Rearvy] Now playing cover art for "${session.title.slice(0, 60)}": ${artNote}`);
    }
    const actions = [];
    if (session.canPrevious) actions.push({ id: "previous", label: "Previous" });
    if (session.canPlayPause) actions.push({ id: "play-pause", label: session.status === "paused" ? "Play" : "Pause", primary: true });
    if (session.canNext) actions.push({ id: "next", label: "Next" });
    hub.publish(
      {
        id: "media:session",
        kind: "media",
        source: "media",
        status: session.status === "paused" ? "paused" : "active",
        title: session.title,
        detail: session.artist || null,
        actions,
        ...(session.artwork ? { artwork: session.artwork } : {}),
        updatedAt: now(),
      },
      { actions: Object.fromEntries(actions.map((action) => [action.id, () => control(action.id)])) }
    );
  }

  function onData(chunk) {
    buffer += chunk.toString("utf8");
    if (buffer.length > MAX_LINE_CHARS) buffer = buffer.slice(-MAX_LINE_CHARS);
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      const session = parseMediaLine(line);
      if (session !== undefined) publish(session);
    }
  }

  function launch() {
    if (!running || child) return;
    try {
      child = spawnProcess("powershell.exe", [...POWERSHELL_ARGS, encodeCommand(MONITOR_SCRIPT)], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch (error) {
      log.warn?.("[Rearvy] Media monitor could not start:", error?.message || error);
      child = null;
      return;
    }
    const current = child;
    buffer = "";
    current.stdout?.on("data", onData);
    current.on("error", () => undefined);
    current.on("exit", () => {
      if (child !== current) return;
      child = null;
      hub.clear("media:session");
      if (running && restarts < MAX_RESTARTS) {
        restarts += 1;
        restartTimer = setTimer(launch, RESTART_DELAY_MS);
        restartTimer?.unref?.();
      }
    });
  }

  return {
    supported,
    /** Starts or stops the monitor to match the platform and the user's consent. */
    sync() {
      const wanted = supported && isAllowed();
      if (wanted && !running) {
        running = true;
        restarts = 0;
        launch();
      } else if (!wanted && running) {
        this.stop();
      }
    },
    stop() {
      running = false;
      clearTimer(restartTimer);
      clearTimer(pausedTimer);
      restartTimer = null;
      pausedTimer = null;
      pausedSince = null;
      const current = child;
      child = null;
      try {
        current?.kill();
      } catch {
        // Already gone.
      }
      hub.clear("media:session");
    },
  };
}

module.exports = { createMediaBridge, parseMediaLine, encodeCommand, MONITOR_SCRIPT, PAUSED_VISIBLE_MS };
