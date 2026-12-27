$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class RearvyForeground {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
}
'@
[RearvyForeground]::SetProcessDpiAwarenessContext([IntPtr]::new(-4)) | Out-Null
$handle = [RearvyForeground]::GetForegroundWindow()
if ($handle -eq [IntPtr]::Zero) { throw 'Desktop is locked or unavailable' }
$foreground = [System.Windows.Automation.AutomationElement]::FromHandle($handle)
$foregroundProcess = $foreground.Current.ProcessId
$foregroundTitle = $foreground.Current.Name
$cache = [System.Windows.Automation.CacheRequest]::new()
foreach ($property in @('IsOffscreenProperty', 'IsPasswordProperty', 'NameProperty', 'BoundingRectangleProperty', 'ProcessIdProperty')) {
  $cache.Add([System.Windows.Automation.AutomationElement]::$property)
}
$rootElement = [System.Windows.Automation.AutomationElement]::RootElement.GetUpdatedCache($cache)
$walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
$queue = [System.Collections.Generic.Queue[System.Windows.Automation.AutomationElement]]::new()
$queue.Enqueue($rootElement)
$sensitive = [System.Collections.Generic.List[object]]::new()
$labels = [System.Collections.Generic.List[string]]::new()
$visited = 0
while ($queue.Count -gt 0) {
  $visited++
  if ($visited -gt 6000) { throw 'Accessibility scan exceeded its safety limit' }
  $element = $queue.Dequeue()
  try {
    $current = $element.Cached
    # Hidden tab trees can contain thousands of controls. They cannot contribute
    # pixels to this capture, so do not descend into their offscreen children.
    if ($current.IsOffscreen -and $element -ne $rootElement) { continue }
    if (-not $current.IsOffscreen) {
      $rect = $current.BoundingRectangle
      $isSensitive = $current.IsPassword -or $current.Name -match '(?i)password|secret|token|otp|cvv|cvc|credit.card|private.key|social.security|\bpin\b'
      if ($isSensitive -and -not $rect.IsEmpty) {
        $sensitive.Add(@{ x=$rect.X; y=$rect.Y; width=$rect.Width; height=$rect.Height })
      } elseif ($current.ProcessId -eq $foregroundProcess -and $labels.Count -lt 100) {
        $name = $current.Name
        if ($name.Length -gt 150) { $name = $name.Substring(0,150) }
        if ($name) { $labels.Add($name) }
      }
    }
    $child = $walker.GetFirstChild($element, $cache)
    while ($null -ne $child) {
      $queue.Enqueue($child)
      $child = $walker.GetNextSibling($child, $cache)
    }
  } catch [System.Windows.Automation.ElementNotAvailableException] {
    # A control that closed mid-scan (a tooltip, a tab, a notification) is no longer on screen, so it cannot hold
    # anything sensitive and needs no masking. Skip it instead of failing the whole observation.
    continue
  }
}
if ([RearvyForeground]::GetForegroundWindow() -ne $handle) { throw 'Foreground changed during privacy inspection' }
$processName = (Get-Process -Id $foregroundProcess -ErrorAction Stop).ProcessName
@{ title=$foregroundTitle; process=$processName; labels=@($labels); sensitive=@($sensitive) } | ConvertTo-Json -Depth 4 -Compress
