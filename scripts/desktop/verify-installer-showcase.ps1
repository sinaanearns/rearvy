param(
  [switch]$Wizard,
  [string]$MakeNsis = "$env:LOCALAPPDATA\electron-builder\Cache\nsis\nsis-3.0.4.1\Bin\makensis.exe"
)
$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$resourcePath = Join-Path $repoRoot 'desktop-app/build'
$outputDirectory = Join-Path $repoRoot 'desktop-app/.generated/installer-showcase'
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
if (!(Test-Path -LiteralPath $MakeNsis)) { throw "NSIS compiler not found: $MakeNsis" }
$stdUtilsInclude = Join-Path $repoRoot 'desktop-app/node_modules/app-builder-lib/templates/nsis/include'
$stdUtilsPlugins = Join-Path (Split-Path (Split-Path $MakeNsis)) '../nsis-resources-3.4.1/plugins/x86-unicode'
$fixture = if ($Wizard) { 'installer-theme-smoke.nsi' } else { 'installer-showcase-smoke.nsi' }
& $MakeNsis /V2 "/X!addincludedir $stdUtilsInclude" "/X!addplugindir /x86-unicode $stdUtilsPlugins" "/DBUILD_RESOURCES_DIR=$resourcePath" "/DOUTPUT_DIR=$outputDirectory" (Join-Path $PSScriptRoot $fixture)
if ($LASTEXITCODE -ne 0) { throw 'NSIS showcase compilation failed.' }

# Capture only the test process's own window; no desktop screenshot or input.
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
public static class ShowcaseWindow {
    public delegate bool EnumProc(IntPtr hwnd, IntPtr value);
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr value);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr value);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32.dll")] static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr hwnd, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetDlgItem(IntPtr parent, int id);
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
    public static string LastSlide;
    public static IntPtr WizardWindow;
    public static void NextPage() { PostMessage(WizardWindow, 0x111, new IntPtr(1), GetDlgItem(WizardWindow, 1)); }
    public static bool Capture(uint pid, string path) { return CapturePage(pid, path, true); }
    public static bool CapturePage(uint pid, string path, bool requireArtwork) {
        IntPtr target = IntPtr.Zero;
        EnumWindows((hwnd, _) => {
            uint owner; GetWindowThreadProcessId(hwnd, out owner);
            if (owner == pid) {
                var title = new StringBuilder(512); GetWindowText(hwnd, title, title.Capacity);
                if (title.ToString().StartsWith("Rearvy installer showcase preview")) target = hwnd;
            }
            return true;
        }, IntPtr.Zero);
        if (target == IntPtr.Zero) return false;
        WizardWindow = target;
        IntPtr artwork = IntPtr.Zero, progress = IntPtr.Zero, details = IntPtr.Zero;
        EnumChildWindows(target, (hwnd, _) => {
            var title = new StringBuilder(512); GetWindowText(hwnd, title, title.Capacity);
            if (title.ToString().StartsWith("Rearvy: research topics") || title.ToString().StartsWith("Rearvy showcase slide")) { artwork = hwnd; LastSlide = SendMessage(hwnd, 0x173, IntPtr.Zero, IntPtr.Zero).ToString(); }
            if (GetDlgCtrlID(hwnd) == 1004) progress = hwnd;
            if (GetDlgCtrlID(hwnd) == 1016) details = hwnd;
            return true;
        }, IntPtr.Zero);
        if (requireArtwork && (artwork == IntPtr.Zero || progress == IntPtr.Zero || details == IntPtr.Zero)) return false;
        Rect a, p, d, w;
        if (requireArtwork) {
        GetWindowRect(artwork, out a); GetWindowRect(progress, out p);
        GetWindowRect(details, out d); GetWindowRect(target, out w);
        if (a.Left < d.Left || a.Right > d.Right || a.Top < d.Top || a.Bottom > d.Bottom || a.Top < p.Bottom)
            throw new Exception("Artwork overlaps native controls or exceeds the details area.");
        if (a.Right <= a.Left || a.Bottom <= a.Top) throw new Exception("Artwork has no visible area.");
        }
        GetWindowRect(target, out w);
        using (var bitmap = new Bitmap(w.Right-w.Left, w.Bottom-w.Top)) {
            using (var graphics = Graphics.FromImage(bitmap)) {
                var dc = graphics.GetHdc();
                try { if (!PrintWindow(target, dc, 2)) throw new Exception("Preview capture failed."); }
                finally { graphics.ReleaseHdc(dc); }
            }
            bitmap.Save(path, ImageFormat.Png);
        }
        return true;
    }
}
'@
if ($Wizard) {
  $wizardProcess = Start-Process -FilePath (Join-Path $outputDirectory 'installer-theme-preview.exe') -PassThru -WindowStyle Hidden
  try {
    foreach ($pageName in @('license', 'directory', 'components', 'start-menu', 'finish')) {
      Start-Sleep -Milliseconds 850
      if (![ShowcaseWindow]::CapturePage($wizardProcess.Id, (Join-Path $outputDirectory "wizard-$pageName.png"), $false)) { throw "Cannot capture $pageName" }
      [ShowcaseWindow]::NextPage()
    }
    if (!$wizardProcess.WaitForExit(5000)) { throw 'Wizard did not close after Finish.' }
    if ($wizardProcess.ExitCode -ne 0) { throw "Wizard exited with $($wizardProcess.ExitCode)" }
    Write-Output 'PASS: license, directory, components, start menu, finish, and native navigation.'
  } finally {
    if (!$wizardProcess.HasExited) { $wizardProcess.Kill() }
    $wizardProcess.Dispose()
  }
  exit 0
}
$executable = Join-Path $outputDirectory 'installer-showcase-preview.exe'
$screenshot = Join-Path $outputDirectory 'installer-showcase-preview.png'
$lifecyclePass = Join-Path $outputDirectory 'lifecycle-pass.txt'
if (Test-Path -LiteralPath $lifecyclePass) { Remove-Item -LiteralPath $lifecyclePass }
$preview = Start-Process -FilePath $executable -PassThru -WindowStyle Hidden
try {
  $captured = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    if ($preview.HasExited) { throw "Preview exited before capture: $($preview.ExitCode)" }
    if ([ShowcaseWindow]::Capture($preview.Id, $screenshot)) { $captured = $true; break }
    Start-Sleep -Milliseconds 200
  }
  if (!$captured) { throw 'Preview window did not become ready.' }
  Start-Sleep -Milliseconds 300
  [void][ShowcaseWindow]::Capture($preview.Id, $screenshot)
  $seenSlides = [Collections.Generic.HashSet[string]]::new()
  [void]$seenSlides.Add([ShowcaseWindow]::LastSlide)
  for ($slide = 1; $slide -le 4; $slide++) {
    Start-Sleep -Milliseconds 1250
    if (![ShowcaseWindow]::Capture($preview.Id, (Join-Path $outputDirectory "installer-slide-$slide.png"))) { throw "Slide $slide capture failed." }
    [void]$seenSlides.Add([ShowcaseWindow]::LastSlide)
  }
  if ($seenSlides.Count -lt 4) { throw "Only $($seenSlides.Count) slides were observed." }
  if (!$preview.WaitForExit(25000)) { throw 'Preview lifecycle check timed out.' }
  if ($preview.ExitCode -ne 0) { throw "Preview lifecycle failed: $($preview.ExitCode)" }
  if (!(Test-Path -LiteralPath $lifecyclePass)) { throw 'Install page leave callback was not verified.' }
} finally {
  if (!$preview.HasExited) { $preview.Kill() }
  $preview.Dispose()
}
$silent = Start-Process -FilePath $executable -ArgumentList '/S' -PassThru -WindowStyle Hidden
try {
  if (!$silent.WaitForExit(10000)) { throw 'Silent preview timed out.' }
  if ($silent.ExitCode -ne 0) { throw "Silent preview failed: $($silent.ExitCode)" }
} finally {
  if (!$silent.HasExited) { $silent.Kill() }
  $silent.Dispose()
}
Write-Output "PASS: native layout, four-slide rotation, bitmap/timer cleanup, and silent mode. Preview: $screenshot"
