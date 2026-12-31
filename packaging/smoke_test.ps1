<#
.SYNOPSIS
  Smoke test of the MuSheefacT Windows build: the staged folder, or the Setup exe in a throw-away folder.

.DESCRIPTION
  Everything happens under -WorkDir, in folders whose names contain Chinese characters and spaces (like a
  Taiwanese user profile): %LOCALAPPDATA%\MuSheefacT (MUSHEEFACT_LOCAL) and Documents (MST_DOCUMENTS_DIR).
  The real Documents\MuSheefacT and %LOCALAPPDATA%\MuSheefacT are never touched.

  -Stage DIR (default packaging\_build\stage): runs DIR\python\pythonw.exe DIR\app\launcher.pyw --hidden
  --no-browser, checks GET /, /api/ping, /api/config (installed mode, local vendor files, library in the test
  Documents), /vendor/vexflow.js, that /api/quit refuses a missing or wrong token, that a second launch does not
  start a second server, then "launcher.pyw --stop" and that our processes are gone.

  -Installer EXE: installs silently into -WorkDir (/CURRENTUSER /NOSHORTCUTS /TASKS="": no Start menu or desktop
  shortcut), runs the same checks on the installed copy, uninstalls silently and checks that the program
  folder, the test MUSHEEFACT_LOCAL data and the uninstall registration (HKCU ...\Uninstall\{AppId}_is1) are
  gone and the library is still there. Refuses to run when MuSheefacT is really installed on this computer.
  Exit code = number of failed checks.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\smoke_test.ps1 -Stage packaging\_build\stage
  powershell -ExecutionPolicy Bypass -File packaging\smoke_test.ps1 -Installer packaging\dist\MuSheefacT-Setup-0.2.0.exe
#>
param(
  [string]$Stage = "",
  [string]$Installer = "",
  [string]$WorkDir = ""
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
if (-not $WorkDir) { $WorkDir = Join-Path $env:TEMP "musheefact-smoke" }
$WorkDir = [IO.Path]::GetFullPath($WorkDir)
function Z([int[]]$c) { -join ($c | ForEach-Object { [char]$_ }) }
$User  = Join-Path $WorkDir ((Z 0x6E2C,0x8A66) + " " + (Z 0x4F7F,0x7528,0x8005))                    # test user
$Local = Join-Path $User ((Z 0x672C,0x6A5F) + " " + (Z 0x8CC7,0x6599) + "\MuSheefacT")              # local data\MuSheefacT
$Docs  = Join-Path $User ((Z 0x6587,0x4EF6) + " " + (Z 0x8CC7,0x6599,0x593E))                       # documents folder
$Library = Join-Path $Docs "MuSheefacT\library"
$Tmp = Join-Path $WorkDir "tmp"
if (-not $Local.StartsWith($WorkDir)) { throw "bad paths (is this file saved as ASCII?)" }
if (Test-Path $User) { throw "$User exists - remove it or use another -WorkDir" }
$AppId = "{ECDCC1D8-47D8-4890-A5CC-6397C9C2DBD7}"
$UninstKey = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\${AppId}_is1"
New-Item -ItemType Directory -Force $Tmp | Out-Null
Get-ChildItem Env: | Where-Object { $_.Name -like "MST_*" -or $_.Name -like "MUSHEEFACT_*" } | ForEach-Object { Remove-Item "Env:$($_.Name)" }
$env:MUSHEEFACT_LOCAL = $Local
$env:MST_DOCUMENTS_DIR = $Docs
$env:TEMP = $Tmp; $env:TMP = $Tmp

$fails = New-Object System.Collections.Generic.List[string]
function Check([string]$name, [bool]$ok, [string]$detail = "") {
  if ($ok) { Write-Host "PASS $name" -ForegroundColor Green }
  else { Write-Host "FAIL $name $detail" -ForegroundColor Red; $fails.Add($name) }
}
function Get-Url([string]$url, [hashtable]$headers = @{}, [string]$method = "GET") {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri $url -Method $method -Headers $headers -TimeoutSec 15
    # PowerShell 5.1 decodes a response without charset as Latin-1: read the bytes as UTF-8
    return @{ Status = [int]$r.StatusCode; Body = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) }
  } catch [System.Net.WebException] {
    $resp = $_.Exception.Response
    if ($resp) { return @{ Status = [int]$resp.StatusCode; Body = "" } }
    return @{ Status = 0; Body = "" }
  }
}
function Our-Processes([string]$pyDir) {
  $pyDir = $pyDir.TrimEnd("\") + "\"
  @(Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" |
    Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($pyDir, [StringComparison]::OrdinalIgnoreCase) })
}

function Test-App([string]$Base) {
  $py = Join-Path $Base "python"
  $launcher = Join-Path $Base "app\launcher.pyw"
  Check "launcher present" (Test-Path $launcher)
  $runFile = Join-Path $Local "run\launcher.json"
  Start-Process -FilePath (Join-Path $py "pythonw.exe") -ArgumentList @("`"$launcher`"", "--hidden", "--no-browser") `
    -WorkingDirectory (Join-Path $Base "app") | Out-Null
  $run = $null
  for ($i = 0; $i -lt 120 -and -not $run; $i++) {
    Start-Sleep -Milliseconds 500
    if (Test-Path $runFile) { try { $run = Get-Content -Raw -Encoding UTF8 $runFile | ConvertFrom-Json } catch { } }
  }
  Check "launcher started the server (run file)" ($null -ne $run)
  if (-not $run) {
    $log = Join-Path $Local "logs"
    if (Test-Path $log) { Get-ChildItem $log | ForEach-Object { Write-Host "---- $($_.Name)"; Get-Content $_.FullName -Tail 30 } }
    return
  }
  $port = [int]$run.port
  Check "port $port is 5002+ and not 8765-8799" ($port -ge 5002 -and ($port -lt 8765 -or $port -gt 8799))
  $u = "http://127.0.0.1:$port"
  $r = Get-Url "$u/"
  Check "GET / (200, index.html)" ($r.Status -eq 200 -and $r.Body -match "MuSheefacT")
  $r = Get-Url "$u/api/ping"
  $ping = if ($r.Status -eq 200) { $r.Body | ConvertFrom-Json } else { $null }
  Check "GET /api/ping (installed mode)" ($ping -and $ping.app -eq "MuSheefacT" -and $ping.installed -eq $true) $r.Body
  $r = Get-Url "$u/api/config"
  $cfg = if ($r.Status -eq 200) { $r.Body | ConvertFrom-Json } else { $null }
  Check "GET /api/config" ($null -ne $cfg -and $cfg.version) "status $($r.Status)"
  if ($cfg) {
    Check "vendor libraries load locally" ($cfg.vendor.vexflow.mode -eq "local" -and $cfg.vendor.jspdf.mode -eq "local")
    Check "library in the test Documents folder" ($cfg.library.path -eq $Library -and $cfg.library.default) "$($cfg.library.path)"
  }
  $r = Get-Url "$u/vendor/vexflow.js"
  Check "GET /vendor/vexflow.js (bundled)" ($r.Status -eq 200 -and $r.Body.Length -gt 500000)
  $r = Get-Url "$u/vendor/jspdf.umd.min.js"
  Check "GET /vendor/jspdf.umd.min.js (bundled)" ($r.Status -eq 200)
  # ClaudeLogin is bundled: either ready, or the only thing missing is the user's own claude CLI
  $r = Get-Url "$u/api/ai/providers"
  $cl = if ($r.Status -eq 200) { ($r.Body | ConvertFrom-Json) | Where-Object { $_.name -eq "claude_login" } } else { $null }
  Check "image reading: ClaudeLogin bundled and found" ($cl -and ($cl.available -eq $true -or $cl.hint -match "claude CLI")) "$($cl.hint)"
  $r = Get-Url "$u/api/update"
  Check "GET /api/update answers (installed)" ($r.Status -eq 200 -and ($r.Body | ConvertFrom-Json).installed -eq $true)
  Check "POST /api/quit without token -> 403" ((Get-Url "$u/api/quit" @{} "POST").Status -eq 403)
  Check "POST /api/quit wrong token -> 403" ((Get-Url "$u/api/quit" @{ "X-MuSheefacT-Control" = "nope" } "POST").Status -eq 403)
  Check "settings stay out of the program folder" (-not (Test-Path (Join-Path $Base "app\config.local.json")) -and (Test-Path (Join-Path $Local "logs\server.log")))
  # a second launch must not start another server (named mutex): it only "opens the browser" (--no-browser here)
  $before = (Our-Processes $py).Count
  $p2 = Start-Process -FilePath (Join-Path $py "python.exe") -ArgumentList @("`"$launcher`"", "--no-browser") `
    -WorkingDirectory (Join-Path $Base "app") -PassThru -WindowStyle Hidden
  $done = $p2.WaitForExit(30000)
  Check "second launch exits at once (single instance)" ($done -and (Our-Processes $py).Count -le $before)
  # stop
  $p = Start-Process -FilePath (Join-Path $py "python.exe") -ArgumentList @("-I", "`"$launcher`"", "--stop") `
    -WorkingDirectory (Join-Path $Base "app") -PassThru -WindowStyle Hidden
  $p.WaitForExit(60000) | Out-Null
  Start-Sleep -Seconds 1
  Check "launcher --stop ends our processes" ((Our-Processes $py).Count -eq 0) "$((Our-Processes $py) | ForEach-Object { $_.ProcessId })"
  Check "run file removed" (-not (Test-Path $runFile))
  Check "port $port free again" ((Get-Url "$u/api/ping").Status -eq 0)
}

if ($Installer) {
  $Installer = (Resolve-Path $Installer).Path
  if (Test-Path $UninstKey) { throw "MuSheefacT is installed on this computer (same AppId) - the smoke test would replace it" }
  $Dir = Join-Path $User ("MuSheefacT " + (Z 0x7A0B,0x5F0F))                                   # MuSheefacT program
  $p = Start-Process -FilePath $Installer -Wait -PassThru -ArgumentList @("/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
        "/CURRENTUSER", "/NOSHORTCUTS", "/TASKS=`"`"", "/DIR=`"$Dir`"", "/LOG=`"$WorkDir\install.log`"")
  Check "silent install (exit 0)" ($p.ExitCode -eq 0) "exit $($p.ExitCode)"
  $lnk = @((Join-Path ([Environment]::GetFolderPath("Programs")) "MuSheefacT.lnk"), (Join-Path ([Environment]::GetFolderPath("Desktop")) "MuSheefacT.lnk"))
  Check "no Start menu / desktop shortcut" (-not ($lnk | Where-Object { Test-Path $_ }))
  Test-App $Dir
  New-Item -ItemType Directory -Force $Library | Out-Null
  Set-Content -Encoding UTF8 (Join-Path $Library "keep.mst") "title: keep"
  $unins = Join-Path $Dir "unins000.exe"
  $p = Start-Process -FilePath $unins -Wait -PassThru -ArgumentList @("/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART")
  for ($i = 0; $i -lt 60 -and (Test-Path $Dir); $i++) { Start-Sleep -Milliseconds 500 }   # the uninstaller finishes in a copy
  Check "silent uninstall (exit 0)" ($p.ExitCode -eq 0)
  Check "program folder removed" (-not (Test-Path $Dir))
  Check "local data removed" (-not (Test-Path $Local))
  Check "uninstall registration removed" (-not (Test-Path $UninstKey))
  Check "library kept" (Test-Path (Join-Path $Library "keep.mst"))
} else {
  if (-not $Stage) { $Stage = Join-Path $PSScriptRoot "_build\stage" }
  $Stage = (Resolve-Path $Stage).Path
  Test-App $Stage
}
if ($fails.Count -eq 0) { Write-Host "ALL PASS" -ForegroundColor Green } else { Write-Host "$($fails.Count) FAILED: $($fails -join ', ')" -ForegroundColor Red }
exit $fails.Count
