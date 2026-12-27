const assert = require("node:assert/strict");
const test = require("node:test");

const {
  candidateNames,
  meaningfulTokens,
  normalizeName,
  resolveAppTarget,
  scoreName,
  webFallbackFor,
} = require("./app-resolver.cjs");

const INSTALLED = [
  { name: "Visual Studio Code", path: "C:\\Programs\\Code.exe" },
  { name: "Google Chrome", path: "C:\\Programs\\chrome.exe" },
  { name: "Microsoft Edge", appId: "MSEdge" },
  { name: "Spotify", appId: "Spotify.App" },
  { name: "Notepad", path: "C:\\Windows\\notepad.exe" },
  { name: "Notepad++", path: "C:\\Programs\\notepad++.exe" },
  { name: "Adobe Photoshop 2026", path: "C:\\Programs\\photoshop.exe" },
];

test("names normalize away punctuation, casing, and executable suffixes", () => {
  assert.equal(normalizeName("Visual_Studio-Code.exe"), "visual studio code");
  assert.equal(normalizeName("Notepad++"), "notepad++");
  assert.equal(normalizeName("  Google   Chrome  "), "google chrome");
  assert.equal(normalizeName(null), "");
});

test("filler words are dropped from a spoken request", () => {
  assert.deepEqual(meaningfulTokens("open my spotify app"), ["spotify"]);
  assert.deepEqual(meaningfulTokens("launch the code editor"), ["code", "editor"]);
});

test("aliases expand a request without outranking the literal name", () => {
  const candidates = candidateNames("vscode");
  assert.equal(candidates[0], "vscode");
  assert.ok(candidates.includes("visual studio code"));
});

test("an exact name scores above every looser relationship", () => {
  assert.equal(scoreName("spotify", "Spotify"), 100);
  assert.ok(scoreName("chrome", "Google Chrome") > 0);
  assert.ok(scoreName("spotify", "Spotify") > scoreName("chrome", "Google Chrome"));
  assert.equal(scoreName("spotify", "Adobe Photoshop 2026"), 0);
});

test("a plain app name resolves to one confident match", () => {
  const result = resolveAppTarget("spotify", INSTALLED, { platform: "win32" });
  assert.equal(result.ambiguous, false);
  assert.equal(result.resolved.name, "Spotify");
  assert.deepEqual(result.resolved.target, { kind: "startApp", value: "Spotify.App" });
});

test("a spoken request with filler words still resolves", () => {
  const result = resolveAppTarget("open my spotify app", INSTALLED, {
    platform: "win32",
  });
  assert.equal(result.resolved.name, "Spotify");
});

test("an alias resolves to the installed product name", () => {
  const result = resolveAppTarget("vscode", INSTALLED, { platform: "win32" });
  assert.equal(result.resolved.name, "Visual Studio Code");
});

test("launch targets follow the platform", () => {
  const mac = resolveAppTarget("chrome", INSTALLED, { platform: "darwin" });
  assert.deepEqual(mac.resolved.target, {
    kind: "path",
    value: "C:\\Programs\\chrome.exe",
  });
  const linux = resolveAppTarget("chrome", INSTALLED, { platform: "linux" });
  assert.equal(linux.resolved.target.kind, "path");

  const macNoPath = resolveAppTarget("edge", [{ name: "Microsoft Edge" }], {
    platform: "darwin",
  });
  assert.deepEqual(macNoPath.resolved.target, {
    kind: "open",
    value: "Microsoft Edge",
  });
  const linuxEntry = resolveAppTarget(
    "gimp",
    [{ name: "GIMP", desktopEntry: "gimp.desktop" }],
    { platform: "linux" }
  );
  assert.deepEqual(linuxEntry.resolved.target, {
    kind: "desktopEntry",
    value: "gimp.desktop",
  });
});

test("an unknown app resolves to nothing rather than a wrong guess", () => {
  const result = resolveAppTarget("quantum ledger studio", INSTALLED, {
    platform: "win32",
  });
  assert.equal(result.matches.length, 0);
  assert.equal(result.resolved, null);
});

test("two near-equal candidates are reported as ambiguous instead of guessed", () => {
  const result = resolveAppTarget(
    "note",
    [
      { name: "Notes Pro", path: "a.exe" },
      { name: "Notes Lite", path: "b.exe" },
    ],
    { platform: "win32" }
  );
  assert.equal(result.matches.length, 2);
  assert.equal(result.ambiguous, true);
  assert.equal(result.resolved, null);
});

test("an exact match wins even when a similar app is installed", () => {
  const result = resolveAppTarget("notepad", INSTALLED, { platform: "win32" });
  assert.equal(result.resolved.name, "Notepad");
});

test("results are ranked, bounded, and stable", () => {
  const many = Array.from({ length: 30 }, (_, index) => ({
    name: `Studio ${String(index).padStart(2, "0")}`,
    path: `studio-${index}.exe`,
  }));
  const result = resolveAppTarget("studio", many, { platform: "win32", limit: 3 });
  assert.equal(result.matches.length, 3);
  assert.deepEqual(
    result.matches.map((match) => match.name),
    ["Studio 00", "Studio 01", "Studio 02"]
  );
});

test("a malformed inventory never throws", () => {
  assert.deepEqual(resolveAppTarget("spotify", null).matches, []);
  assert.deepEqual(
    resolveAppTarget("spotify", [null, {}, { name: "" }, 7]).matches,
    []
  );
  assert.deepEqual(resolveAppTarget("", INSTALLED).matches, []);
});

test("a web fallback is only offered for a known web destination", () => {
  const known = { figma: "https://figma.com" };
  assert.deepEqual(webFallbackFor("Figma", known), {
    kind: "url",
    value: "https://figma.com",
  });
  assert.equal(webFallbackFor("spotify", known), null);
  assert.equal(webFallbackFor("figma", { figma: "javascript:alert(1)" }), null);
});
