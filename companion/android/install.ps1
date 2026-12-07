#requires -Version 7
# Installs out\nadia-plus.apk on the connected device and launches it.
param([string]$Serial = $env:ANDROID_SERIAL)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$dev = if ($Serial) { @('-s', $Serial) } else { @() }
& adb @dev install -r (Join-Path $PSScriptRoot 'out\nadia-plus.apk')
& adb @dev shell am start -n nlt.media.treasure.plus/.MainActivity
