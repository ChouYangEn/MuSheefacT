<#
.SYNOPSIS
  Builds the MuSheefacT Windows installer (MuSheefacT-Setup-<version>.exe) with Inno Setup.

.DESCRIPTION
  1. Downloads the relocatable CPython 3.11 (python-build-standalone, install_only), checks its SHA-256,
     stages it without *.pdb, include\, libs\ and CPython's own tests.
  2. Installs the runtime packages (packaging\requirements-installer.txt: exact versions + SHA-256, wheels
     only, no dependency resolution) into that staged Python, then runs "pip check". The installed app
     therefore needs no network and no first-run setup.
  3. Stages the program (app.py, mst\, static\, data\, schemas\, docs\MST-SPEC.md, config.default.json,
     launcher.pyw, the icon) and the browser libraries VexFlow / jsPDF (pinned URL + SHA-256, with their
     license files) into app\static\vendor\, so the score views and PDF export work offline
     (config.default.json "installed" section: vendor.*.mode = local).
  4. Writes THIRD-PARTY-NOTICES.txt (packaging\make_notices.py) and checks every shipped .py compiles.
  5. Compiles packaging\musheefact.iss with ISCC.exe. Without -Iscc it looks in PATH and the usual install
     folders, else downloads Inno Setup 6.7.4 (SHA-256 + Authenticode checked) and unpacks it in portable
     mode into -WorkDir (no registry entries, no Start menu).
  6. Writes <installer>.sha256 and fails when the installer is bigger than -MaxMB.
  Every download is pinned (URL + SHA-256); nothing is installed on this computer.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File packaging\build.ps1
  powershell -ExecutionPolicy Bypass -File packaging\build.ps1 -WorkDir D:\tmp\mst-build -OutDir D:\tmp\mst-dist
#>
param(
  [string]$Version = "",
  [string]$WorkDir = "",
  [string]$OutDir = "",
  [string]$Iscc = "",
  [int]$MaxMB = 60,
  [switch]$StageOnly
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# ---- pinned downloads (same CPython / Inno Setup pins as the KaraStrum installer)
$PyBuild  = "cpython-3.11.18+20261110"
$PyUrl    = "https://github.com/astral-sh/python-build-standalone/releases/download/20261110/cpython-3.11.18%2B20261110-x86_64-pc-windows-msvc-install_only.tar.gz"
$PySha    = "5ca7e23bbcc8933a75f4ae9c3a5e5d1ffae5fd143aec9a9d77cf5124cc6e0eef"
$InnoVer  = "6.7.4"
$InnoUrl  = "https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe"
$InnoSha  = "a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c"
$IslUrl   = "https://raw.githubusercontent.com/jrsoftware/issrc/is-6_7_4/Files/Languages/Unofficial/ChineseTraditional.isl"
$IslSha   = "ab22b0ebf82969d1c9a7208e0e9f60e5119c0c95b9dacc00eb8e5582c7d3c604"
# browser libraries: the same versions as config.default.json vendor.*.cdn (build fails when they differ)
$Vendor = @(
  @{ Name = "vexflow"; Version = "4.2.3"; File = "vexflow.js"
     Url = "https://unpkg.com/vexflow@4.2.3/build/cjs/vexflow.js"
     Sha = "86855aa3f6e2202738d90807a1aa78c039d4264789e016a851c120a1bb8bbb73"
     LicUrl = "https://unpkg.com/vexflow@4.2.3/LICENSE"
     LicSha = "f5b8d8a302220da84066034456fef99821840affcc1fa2d3df94c3c0e81831e5" },
  @{ Name = "jspdf"; Version = "2.5.1"; File = "jspdf.umd.min.js"
     Url = "https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js"
     Sha = "98ccf17aa10c20bb1301762618fcc9b6ab3a4e7f26b6071d64d0b41154df3875"
     LicUrl = "https://cdn.jsdelivr.net/npm/jspdf@2.5.1/LICENSE"
     LicSha = "2d26bfab8a36d2250602c7a7597237e180c5cd3517acc108126e3cb399f483c8" }
)
# ClaudeLogin (MIT, the owner's own package, one standard-library file): drives the user's own Claude Code for the
# image reading. Pinned to a commit: newer than release v0.5.1, it reports why claude failed (e.g. over budget).
$AiCommit = "aa73492d3fbcfca5c461c144f096f000c7f1bb8d"
$AiName   = "ClaudeLogin"
$AiVer    = "0.5.1+aa73492"
$AiBase   = "https://raw.githubusercontent.com/ChouYangEn/ClaudeLogin/$AiCommit"
$AiSha    = "bbc1845c42dfad3e332053f3811ec1c09835c0e6b9059d9d167f91ba6d788ff0"
$AiLicSha = "85cde647be236ebb4651a1bc2a2b9e7e9a7194d0499485bd44affaf457adf0e3"

$Pack = $PSScriptRoot
$Root = Split-Path -Parent $Pack
if (-not $WorkDir) { $WorkDir = Join-Path $Pack "_build" }
if (-not $OutDir) { $OutDir = Join-Path $Pack "dist" }
$WorkDir = [IO.Path]::GetFullPath($WorkDir)
$OutDir = [IO.Path]::GetFullPath($OutDir)
$Dl = Join-Path $WorkDir "downloads"
$Stage = Join-Path $WorkDir "stage"
New-Item -ItemType Directory -Force $Dl, $OutDir | Out-Null

function Step($msg) { Write-Host "==> $msg" -ForegroundColor Cyan }

if (-not $Version) {
  $m = Select-String -Path (Join-Path $Root "mst\__init__.py") -Pattern '__version__\s*=\s*"([^"]+)"'
  if (-not $m) { throw "__version__ not found in mst\__init__.py" }
  $Version = $m.Matches[0].Groups[1].Value
}
# Windows version resources take only numbers: 0.3.0-beta.1 -> 0.3.0
$NumVersion = ($Version -split '[-+]')[0]
if ($NumVersion -notmatch '^\d+(\.\d+){1,3}$') { throw "version $Version does not start with X.Y.Z" }

function Get-Verified([string]$Url, [string]$Sha, [string]$Dest) {
  if ((Test-Path $Dest) -and ((Get-FileHash $Dest -Algorithm SHA256).Hash -eq $Sha.ToUpper())) { return }
  $part = "$Dest.part"
  Write-Host "    download $Url"
  $curl = Join-Path $env:SystemRoot "System32\curl.exe"
  if (Test-Path $curl) {
    & $curl -fL --retry 5 --retry-delay 3 -sS -o $part $Url
    if ($LASTEXITCODE -ne 0) { throw "download failed: $Url" }
  } else {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $part
  }
  $got = (Get-FileHash $part -Algorithm SHA256).Hash
  if ($got -ne $Sha.ToUpper()) { Remove-Item $part -Force; throw "SHA-256 mismatch for $Url`n  expected $Sha`n  got      $got" }
  Move-Item -Force $part $Dest
}

# ---- 1. CPython
Step "CPython $PyBuild"
$pyTar = Join-Path $Dl "$PyBuild-install_only.tar.gz"
Get-Verified $PyUrl $PySha $pyTar
if (Test-Path $Stage) { Remove-Item -Recurse -Force $Stage }
New-Item -ItemType Directory -Force $Stage | Out-Null
$tar = Join-Path $env:SystemRoot "System32\tar.exe"
& $tar -xzf $pyTar -C $Stage
if ($LASTEXITCODE -ne 0) { throw "tar failed" }
$Py = Join-Path $Stage "python"
Get-ChildItem $Py -Recurse -Filter *.pdb | Remove-Item -Force
foreach ($d in "include", "libs", "Lib\test", "Lib\idlelib\idle_test", "Lib\tkinter\test", "Lib\lib2to3\tests") {
  $p = Join-Path $Py $d
  if (Test-Path $p) { Remove-Item -Recurse -Force $p }
}
Get-ChildItem (Join-Path $Py "DLLs") -Filter "_test*.pyd" | Remove-Item -Force
$PyExe = Join-Path $Py "python.exe"
& $PyExe -I -c "import sys, tkinter, ssl, sqlite3; assert sys.version_info[:2] == (3, 11), sys.version"
if ($LASTEXITCODE -ne 0) { throw "the staged Python does not work" }

# ---- 2. runtime packages, into the staged Python
Step "runtime packages (packaging\requirements-installer.txt, hash-locked)"
$pipCache = Join-Path $WorkDir "pip-cache"
& $PyExe -I -m pip install --isolated --disable-pip-version-check --no-warn-script-location --no-input `
  --cache-dir $pipCache --require-hashes --no-deps --only-binary ":all:" -r (Join-Path $Pack "requirements-installer.txt")
if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
& $PyExe -I -m pip check --disable-pip-version-check
if ($LASTEXITCODE -ne 0) { throw "pip check: a bundled package misses a dependency (run packaging\lock_requirements.py)" }
& $PyExe -I -c "import flask, click, PIL, jsonschema; print('    flask', flask.__version__ if hasattr(flask, '__version__') else '', 'pillow', PIL.__version__)"
if ($LASTEXITCODE -ne 0) { throw "the bundled packages do not import" }

# ---- 3. program files + vendor libraries
Step "program files"
$App = Join-Path $Stage "app"
New-Item -ItemType Directory -Force $App, (Join-Path $App "packaging"), (Join-Path $App "docs") | Out-Null
foreach ($f in "app.py", "config.default.json") { Copy-Item (Join-Path $Root $f) (Join-Path $App $f) }
Copy-Item (Join-Path $Pack "launcher.pyw") (Join-Path $App "launcher.pyw")
Copy-Item (Join-Path $Pack "musheefact.ico") (Join-Path $App "packaging\musheefact.ico")
Copy-Item (Join-Path $Root "docs\MST-SPEC.md") (Join-Path $App "docs\MST-SPEC.md")
function Copy-Tree([string]$rel, [string[]]$skip) {
  $src = Join-Path $Root $rel
  Get-ChildItem $src -Recurse -File | Where-Object {
    $r = $_.FullName.Substring($Root.Length + 1)
    -not ($r -match '\\__pycache__\\' -or $r -match '\.pyc$' -or ($skip | Where-Object { $r -like $_ }))
  } | ForEach-Object {
    $r = $_.FullName.Substring($Root.Length + 1)
    $dst = Join-Path $App $r
    New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null
    Copy-Item $_.FullName $dst
  }
}
Copy-Tree "mst" @()
Copy-Tree "schemas" @()
# the owner's songs (data\examples\local) and a legacy in-program library never ship
Copy-Tree "data" @("data\library\*", "data\examples\local\*")
# vendor\*.js of this working copy are replaced by the pinned downloads below
Copy-Tree "static" @("static\vendor\*.js")

Step "browser libraries (pinned)"
$cfgJson = Get-Content -Raw -Encoding UTF8 (Join-Path $Root "config.default.json") | ConvertFrom-Json
$VendorDir = Join-Path $App "static\vendor"
$LicDir = Join-Path $VendorDir "licenses"
New-Item -ItemType Directory -Force $VendorDir, $LicDir | Out-Null
$noticeArgs = @()
foreach ($v in $Vendor) {
  $cdn = $cfgJson.vendor.($v.Name).cdn
  if ($cdn -ne $v.Url) { throw "config.default.json vendor.$($v.Name).cdn ($cdn) differs from the pinned $($v.Url): update the pin in build.ps1" }
  $local = $cfgJson.vendor.($v.Name).local
  if ($local -ne "static/vendor/$($v.File)") { throw "config.default.json vendor.$($v.Name).local is $local, expected static/vendor/$($v.File)" }
  $f = Join-Path $Dl "$($v.Name)-$($v.Version)-$($v.File)"
  Get-Verified $v.Url $v.Sha $f
  Copy-Item $f (Join-Path $VendorDir $v.File)
  $lf = Join-Path $Dl "$($v.Name)-$($v.Version)-LICENSE.txt"
  Get-Verified $v.LicUrl $v.LicSha $lf
  $lic = Join-Path $LicDir "$($v.Name)-LICENSE.txt"
  Copy-Item $lf $lic
  $noticeArgs += @("--vendor", "$($v.Name)=$($v.Version)=$lic")
}
Step "$AiName $AiVer (pinned)"
$AiDir = Join-Path $App "ai-bundled"
New-Item -ItemType Directory -Force $AiDir | Out-Null
$f = Join-Path $Dl "claude_subscription-$AiVer.py"
Get-Verified "$AiBase/claude_subscription.py" $AiSha $f
Copy-Item $f (Join-Path $AiDir "claude_subscription.py")
$lf = Join-Path $Dl "$AiName-$AiVer-LICENSE.txt"
Get-Verified "$AiBase/LICENSE" $AiLicSha $lf
Copy-Item $lf (Join-Path $AiDir "ClaudeLogin-LICENSE.txt")
$noticeArgs += @("--ai", "$AiName=$AiVer=$(Join-Path $AiDir 'ClaudeLogin-LICENSE.txt')")
$dirty = $null
try { $dirty = (& git -C $Root status --porcelain 2>$null) } catch { }
if ($dirty) { Write-Host "    note: the working tree has uncommitted changes; they are included" -ForegroundColor Yellow }

# ---- 4. notices + compile check
Step "THIRD-PARTY-NOTICES.txt"
& $PyExe -I (Join-Path $Pack "make_notices.py") $Py (Join-Path $Stage "THIRD-PARTY-NOTICES.txt") --version $Version `
  --python-build $PyBuild @noticeArgs
if ($LASTEXITCODE -ne 0) { throw "make_notices.py failed" }
& $PyExe -I -m compileall -q -j 0 $App | Out-Null
if ($LASTEXITCODE -ne 0) { throw "a program file does not compile" }
Get-ChildItem $App, $Py -Recurse -Directory -Filter __pycache__ | Remove-Item -Recurse -Force
if ($StageOnly) { Write-Host "staged: $Stage"; exit 0 }

# ---- 5. Inno Setup
Step "Inno Setup"
function Find-Iscc {
  if ($Iscc) { return $Iscc }
  $c = Get-Command ISCC.exe -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($k in "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1",
                 "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1",
                 "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Inno Setup 6_is1") {
    $loc = (Get-ItemProperty $k -ErrorAction SilentlyContinue).InstallLocation
    if ($loc -and (Test-Path (Join-Path $loc "ISCC.exe"))) { return (Join-Path $loc "ISCC.exe") }
  }
  $portable = Join-Path $WorkDir "tools\innosetup-$InnoVer\ISCC.exe"
  if (Test-Path $portable) { return $portable }
  $exe = Join-Path $Dl "innosetup-$InnoVer.exe"
  Get-Verified $InnoUrl $InnoSha $exe
  $sig = Get-AuthenticodeSignature $exe
  if ($sig.Status -ne "Valid") { throw "Inno Setup installer signature: $($sig.Status)" }
  $dir = Split-Path $portable
  # portable mode: no uninstaller, no registry entries, no Start menu / desktop icons
  $p = Start-Process -FilePath $exe -Wait -PassThru -ArgumentList @("/VERYSILENT", "/SUPPRESSMSGBOXES", "/NORESTART",
        "/CURRENTUSER", "/PORTABLE=1", "/NOICONS", "/DIR=`"$dir`"")
  if ($p.ExitCode -ne 0 -or -not (Test-Path $portable)) { throw "unpacking Inno Setup failed ($($p.ExitCode))" }
  return $portable
}
$IsccExe = Find-Iscc
Write-Host "    $IsccExe"
$IslDir = Join-Path $WorkDir "isl"
New-Item -ItemType Directory -Force $IslDir | Out-Null
Get-Verified $IslUrl $IslSha (Join-Path $IslDir "ChineseTraditional.isl")
# ISCC reads scripts without a BOM in the ANSI code page: compile a UTF-8-with-BOM, CRLF copy
$iss = Join-Path $WorkDir "musheefact.iss"
$text = [IO.File]::ReadAllText((Join-Path $Pack "musheefact.iss"), [Text.Encoding]::UTF8) -replace "`r?`n", "`r`n"
[IO.File]::WriteAllText($iss, $text, (New-Object Text.UTF8Encoding $true))
& $IsccExe /Qp "/DAppVersion=$Version" "/DNumVersion=$NumVersion" "/DStageDir=$Stage" "/DOutDir=$OutDir" `
  "/DIslDir=$IslDir" "/DIconFile=$(Join-Path $Pack 'musheefact.ico')" $iss
if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }

# ---- 6. result
$setup = Join-Path $OutDir "MuSheefacT-Setup-$Version.exe"
$sha = (Get-FileHash $setup -Algorithm SHA256).Hash.ToLower()
[IO.File]::WriteAllText("$setup.sha256", "$sha *MuSheefacT-Setup-$Version.exe`n", (New-Object Text.UTF8Encoding $false))
# same file under a fixed name: the download buttons point at releases/latest/download/MuSheefacT-Setup.exe
Copy-Item -LiteralPath $setup -Destination (Join-Path $OutDir "MuSheefacT-Setup.exe") -Force
$mb = (Get-Item $setup).Length / 1MB
Write-Host ("installer: {0}  ({1:N1} MB)" -f $setup, $mb) -ForegroundColor Green
Write-Host "SHA-256:   $sha"
if ($mb -gt $MaxMB) { throw ("the installer is {0:N1} MB, more than {1} MB" -f $mb, $MaxMB) }
