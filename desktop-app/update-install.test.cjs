const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

/**
 * Guards for in-place updates. A desktop update must install silently into
 * the folder Rearvy already lives in, keep the user's shortcuts and settings,
 * and ask to restart once per version. Each of these broke before: the setup
 * wizard reopened on every update, an update could pick the default folder
 * instead of the existing one, and the old uninstaller removed shortcuts.
 */
const main = fs.readFileSync(path.join(__dirname, "main.cjs"), "utf8");
const installer = fs.readFileSync(path.join(__dirname, "build", "installer.nsh"), "utf8");

test("an update installs silently and reopens Rearvy, never through the setup wizard", () => {
  const calls = main.match(/quitAndInstall\([^)]*\)/g) ?? [];
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call, "quitAndInstall(true, true)");
  }
});

test("an update that is already downloaded is not checked, downloaded or offered again", () => {
  assert.match(main, /if \(updateState\.downloaded\) \{\s*return \{ ok: true, reason: "downloaded" \};/);
  assert.match(main, /if \(alreadyPrompted\) return;/);
});

test("the installer keeps an existing install folder and only defaults on a first install", () => {
  const init = installer.slice(installer.indexOf("!macro customInit"), installer.indexOf("!macroend", installer.indexOf("!macro customInit")));
  assert.match(init, /ReadRegStr \$0 HKCU "\$\{INSTALL_REGISTRY_KEY\}" InstallLocation/);
  assert.match(init, /\$\{If\} \$0 == ""\s*StrCpy \$INSTDIR/);
});

test("the uninstall step an update runs first keeps shortcuts and file associations", () => {
  const start = installer.indexOf("!macro customUnInstall");
  const body = installer.slice(start, installer.indexOf("!macroend", start));
  const guard = body.indexOf("${IfNot} ${isUpdated}");
  assert.ok(guard > 0, "removal is skipped during an update");
  assert.ok(guard < body.indexOf("Delete"), "nothing is deleted before the update check");
  assert.ok(body.trimEnd().endsWith("${EndIf}"));
});

test("a silent update keeps the Start menu folder chosen at install", () => {
  assert.match(installer, /ReadRegStr \$StartMenuFolder HKCU "Software\\Rearvy" "StartMenuFolder"/);
});

test("a finished download never interrupts work: no pop-up, just a quiet notification", () => {
  const handler = main.slice(main.indexOf('updater.on("update-downloaded"'), main.indexOf('updater.on("error"'));
  assert.doesNotMatch(handler, /showMessageBox/, "no dialog pops up on its own");
  assert.doesNotMatch(handler, /quitAndInstall|installDownloadedUpdate/, "nothing restarts on its own");
  assert.match(handler, /notifyUpdateReady\(/);
  const notify = main.slice(main.indexOf("function notifyUpdateReady"), main.indexOf("function installDesktopUpdate"));
  assert.match(notify, /silent: true/);
  assert.match(notify, /notification\.on\("click"/, "the restart question only appears when the user clicks");
  assert.match(notify, /defaultId: 1/, "the default answer is Later");
});

test("a failed check or download retries soon, so an update finishes without the user signing in", () => {
  assert.match(main, /function scheduleUpdateRetry\(/);
  const scheduled = main.match(/scheduleUpdateRetry\(\)/g) ?? [];
  assert.ok(scheduled.length >= 3, "check, download and updater errors all schedule a retry");
  assert.match(main, /powerMonitor\.on\("resume", \(\) => scheduleUpdateRetry/);
});
