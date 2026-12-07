#requires -Version 7
# Builds out\nadia-plus.apk from scratch with raw SDK tools (no Gradle).
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$root       = $PSScriptRoot
$jdk        = 'C:\jdk-21.0.7+6'
$sdk        = 'C:\android_sdk'
$bt         = Join-Path $sdk 'build-tools\36.0.0'  # 34.0.0's d8 (R8 8.2) crashes on JDK 21 inner classes
$androidJar = Join-Path $sdk 'platforms\android-34\android.jar'
$dist       = Join-Path $root '..\dist'
$build      = Join-Path $root 'build'
$out        = Join-Path $root 'out'
$keystore   = Join-Path $root 'keystore\debug.keystore'

$env:JAVA_HOME = $jdk
$env:PATH = "$jdk\bin;$env:PATH"

if (Test-Path $build) { Remove-Item -Recurse -Force $build }
New-Item -ItemType Directory -Force $build, $out, "$build\classes", "$build\dex" | Out-Null

# Assets: placeholder companion.js, overlaid by everything in companion\dist when that directory exists.
Copy-Item -Recurse (Join-Path $root 'assets') "$build\assets"
if (Test-Path $dist) {
    Write-Host "Overlaying companion files from $((Resolve-Path $dist).Path)"
    Copy-Item -Recurse -Force "$dist\*" "$build\assets\companion"
    if (-not (Test-Path "$dist\companion.js")) { Write-Host 'dist has no companion.js: placeholder kept' }
} else {
    Write-Host 'companion\dist not found: packaging placeholder companion.js'
}

# Resources + manifest
& "$bt\aapt2.exe" compile --dir (Join-Path $root 'res') -o "$build\res.zip"
& "$bt\aapt2.exe" link -o "$build\base.apk" -I $androidJar `
    --manifest (Join-Path $root 'AndroidManifest.xml') "$build\res.zip" `
    --min-sdk-version 24 --target-sdk-version 34 --version-code 1 --version-name 1.0

# Java -> dex
$sources = Get-ChildItem -Recurse -Filter *.java (Join-Path $root 'src') | ForEach-Object FullName
& javac --release 11 -encoding UTF-8 -Xlint:-options -cp $androidJar -d "$build\classes" @sources
$classes = Get-ChildItem -Recurse -Filter *.class "$build\classes" | ForEach-Object FullName
& "$bt\d8.bat" --release --min-api 24 --lib $androidJar --output "$build\dex" @classes

# Add classes.dex and assets (aapt2 -A writes backslash entry names on Windows, so add them here).
# Existing entries (e.g. the stored resources.arsc) are kept as-is.
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$build\base.apk", 'Update')
try {
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$build\dex\classes.dex", 'classes.dex') | Out-Null
    $assetsRoot = (Resolve-Path "$build\assets").Path
    foreach ($f in Get-ChildItem -Recurse -File $assetsRoot) {
        $name = 'assets/' + $f.FullName.Substring($assetsRoot.Length + 1).Replace('\', '/')
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f.FullName, $name) | Out-Null
    }
} finally { $zip.Dispose() }

& "$bt\zipalign.exe" -p -f 4 "$build\base.apk" "$build\aligned.apk"

if (-not (Test-Path $keystore)) {
    New-Item -ItemType Directory -Force (Split-Path $keystore) | Out-Null
    & keytool -genkeypair -keystore $keystore -storepass android -keypass android -alias nadiaplus `
        -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=Nadia Plus Debug'
}
$apk = Join-Path $out 'nadia-plus.apk'
& "$bt\apksigner.bat" sign --ks $keystore --ks-pass pass:android --key-pass pass:android `
    --out $apk "$build\aligned.apk"
& "$bt\apksigner.bat" verify $apk
Write-Host "Built $apk"
