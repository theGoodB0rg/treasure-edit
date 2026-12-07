#requires -Version 7
# Builds Nadia+ end to end:
#   1. game data  - pulled from the installed game's APK (phone via adb) unless -Apk is given
#   2. quest graph - analyzer\build-graph.js  -> dist\questgraph.json
#   3. plugin      - plugin\build.js          -> dist\companion.js
#   4. app         - android\build.ps1        -> android\out\nadia-plus.apk
# -Install also installs and launches it on the connected phone.
param([string]$Apk, [switch]$Install, [string]$Serial = $env:ANDROID_SERIAL)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$root = $PSScriptRoot
$work = Join-Path $root '..\work\apk'
$data = Join-Path $work 'x\assets\data'
$dev = if ($Serial) { @('-s', $Serial) } else { @() }
New-Item -ItemType Directory -Force $work | Out-Null

if (-not $Apk) {
    $Apk = Join-Path $work 'base.apk'
    $remote = ((& adb @dev shell pm path nlt.media.treasure) -replace '^package:', '').Trim()
    if (-not $remote) { throw 'Treasure of Nadia is not installed on the phone.' }
    $remoteSize = [long]((& adb @dev shell stat -c %s $remote).Trim())
    if (-not (Test-Path $Apk) -or (Get-Item $Apk).Length -ne $remoteSize) {
        Write-Host "Pulling the game APK ($([math]::Round($remoteSize / 1MB)) MB)..."
        & adb @dev pull $remote $Apk | Out-Null
    }
}

# Only the data files are needed; re-extract when the APK is newer than them.
$stamp = Join-Path $data 'System.json'
if (-not (Test-Path $stamp) -or (Get-Item $Apk).LastWriteTime -gt (Get-Item $stamp).LastWriteTime) {
    Write-Host 'Extracting game data...'
    & python -I -c "import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); [z.extract(n, sys.argv[2]) for n in z.namelist() if n.startswith('assets/data/')]" $Apk (Join-Path $work 'x')
}

& node (Join-Path $root 'analyzer\build-graph.js') $data (Join-Path $root 'dist\questgraph.json')
& node (Join-Path $root 'plugin\build.js')
& pwsh -File (Join-Path $root 'android\build.ps1')
if ($Install) { & pwsh -File (Join-Path $root 'android\install.ps1') -Serial $Serial }
