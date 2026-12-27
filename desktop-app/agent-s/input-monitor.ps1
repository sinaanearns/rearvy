$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class RearvyInputMonitor {
  private delegate IntPtr Hook(int code, IntPtr message, IntPtr data);
  private static Hook keyboard = Keyboard, mouse = Mouse;
  [StructLayout(LayoutKind.Sequential)] private struct KeyboardData { public uint key, scan, flags, time; public UIntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] private struct MouseData { public int x, y; public uint data, flags, time; public UIntPtr extra; }
  [DllImport("user32.dll", SetLastError=true)] private static extern IntPtr SetWindowsHookEx(int kind, Hook callback, IntPtr module, uint thread);
  [DllImport("user32.dll")] private static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
  [DllImport("user32.dll")] private static extern bool UnhookWindowsHookEx(IntPtr hook);
  [DllImport("kernel32.dll", CharSet=CharSet.Auto)] private static extern IntPtr GetModuleHandle(string name);
  private static void Report() { Console.WriteLine("takeover"); Console.Out.Flush(); }
  private static IntPtr Keyboard(int code, IntPtr message, IntPtr data) {
    if (code >= 0 && (Marshal.PtrToStructure<KeyboardData>(data).flags & 0x10) == 0) Report();
    return CallNextHookEx(IntPtr.Zero, code, message, data);
  }
  private static IntPtr Mouse(int code, IntPtr message, IntPtr data) {
    if (code >= 0 && (Marshal.PtrToStructure<MouseData>(data).flags & 1) == 0) Report();
    return CallNextHookEx(IntPtr.Zero, code, message, data);
  }
  public static void Run() {
    IntPtr module = GetModuleHandle(null);
    IntPtr kh = SetWindowsHookEx(13, keyboard, module, 0), mh = SetWindowsHookEx(14, mouse, module, 0);
    if (kh == IntPtr.Zero || mh == IntPtr.Zero) throw new Exception("Input monitoring unavailable");
    try { Console.WriteLine("ready"); Console.Out.Flush(); Application.Run(); }
    finally { UnhookWindowsHookEx(kh); UnhookWindowsHookEx(mh); }
  }
}
'@
[RearvyInputMonitor]::Run()
