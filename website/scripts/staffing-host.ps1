param([switch]$Initialize)
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'Rearvy\StaffingHost'
$file = Join-Path $root 'host.dpapi'
if ($Initialize) {
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    if (!(Test-Path -LiteralPath $file)) {
        $bytes = New-Object byte[] 32
        $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
        $key = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
        ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $file
    }
    $key = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath $file | ConvertTo-SecureString)).Password
    $hash = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::ASCII.GetBytes($key))).Replace('-', '').ToLowerInvariant() }
    finally { $hash.Dispose() }
    exit
}
$lock = [IO.File]::Open((Join-Path $root 'running.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    Set-Location (Split-Path $PSScriptRoot)
    $log = Join-Path $root 'status.log'
    while ($true) {
        if ((Test-Path $log) -and (Get-Item $log).Length -gt 2MB) { Clear-Content -LiteralPath $log }
        $env:REARVY_STAFFING_TOKEN = [Net.NetworkCredential]::new('', (Get-Content -LiteralPath $file | ConvertTo-SecureString)).Password
        try {
            & "$env:ProgramFiles\nodejs\node.exe" --no-deprecation scripts/start-staffing-host.cjs |
                ForEach-Object {
                    if ("$_" -match '^\d{4}-\d\d-\d\dT[0-9:.]+Z (online|offline|transport error|response \d+|poll checked=\d+ failed=\d+|poll or cleanup failed|storage quota exhausted|local model unavailable)$') {
                        Add-Content -LiteralPath $log -Value "$_"
                    }
                }
        } catch { Add-Content -LiteralPath $log -Value 'Host startup failed' }
        finally { Remove-Item Env:REARVY_STAFFING_TOKEN }
        Start-Sleep -Seconds 30
    }
} finally { $lock.Dispose() }
