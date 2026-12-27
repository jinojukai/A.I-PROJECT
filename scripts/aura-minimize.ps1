$ErrorActionPreference = "Stop"
# Minimize only the AURA application window; never terminate its process.
$processes = @(Get-Process -Name "AURA" -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 })
if ($processes.Count -eq 0) {
  Write-Error "No visible AURA window was found. This repository currently has no desktop UI; launch the AURA desktop app first."
  exit 2
}
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class AuraWindow {
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
foreach ($process in $processes) {
  [void][AuraWindow]::ShowWindow($process.MainWindowHandle, 6)
}
