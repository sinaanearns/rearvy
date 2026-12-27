param([string[]]$Images)
# Lists the titles of every visible top-level window of the named programs, one
# "image|title" line each. `tasklist /v` reports a single title per process, so a
# browser with a Picture-in-Picture window hides the title of its main window.
$ErrorActionPreference = "Stop"
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class RearvyWindowTitles {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  public static List<KeyValuePair<uint, string>> Titles() {
    var found = new List<KeyValuePair<uint, string>>();
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      var text = new StringBuilder(256);
      if (GetWindowText(h, text, 256) == 0) return true;
      uint pid;
      GetWindowThreadProcessId(h, out pid);
      found.Add(new KeyValuePair<uint, string>(pid, text.ToString()));
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$wanted = @{}
foreach ($image in $Images) {
  foreach ($process in Get-Process -Name ([IO.Path]::GetFileNameWithoutExtension($image)) -ErrorAction SilentlyContinue) {
    $wanted[[uint32]$process.Id] = $image.ToLowerInvariant()
  }
}
foreach ($entry in [RearvyWindowTitles]::Titles()) {
  if ($wanted.ContainsKey($entry.Key)) { "$($wanted[$entry.Key])|$($entry.Value)" }
}
