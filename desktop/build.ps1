param(
    [ValidateSet('app', 'installer', 'updater', 'uninstaller', 'all', 'all-qa')]
    [string]$Target = 'all',
    # QA capture build: same sources compiled with ATC24_QA_BUILD=1. All QA
    # capture/preview hooks live only in this separate output folder.
    [switch]$QaCapture,
    [switch]$Clean,
    # Optional Authenticode signing. Import a trusted code-signing certificate
    # into Cert:\CurrentUser\My, then pass its thumbprint or set
    # ATC24_SIGN_THUMBPRINT. Without a certificate the build is unsigned; Google
    # cannot verify the publisher and may keep warning about the download.
    [string]$SignThumbprint = $env:ATC24_SIGN_THUMBPRINT,
    # Optional alternate output folder. The default stays desktop/build; this
    # lets a release build run while an older copy of the app is open from the
    # default folder (Windows locks a running EXE/DLL against overwrite).
    [string]$OutDir = ''
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$project = Split-Path -Parent $root
$src = Join-Path $root 'src'
$vendor = Join-Path $root 'vendor\discord-rpc-3.4.0'
$webview = Join-Path $root 'vendor\webview2'
$isQa = $Target -eq 'all-qa' -or $QaCapture
$effectiveTarget = if ($Target -eq 'all-qa') { 'all' } else { $Target }
$defaultOut = if ($isQa) { 'build-qa' } else { 'build' }
$out = if ($OutDir) { if ([System.IO.Path]::IsPathRooted($OutDir)) { $OutDir } else { Join-Path $root $OutDir } } else { Join-Path $root $defaultOut }
$obj = Join-Path $out 'obj'

$versionLine = Select-String -Path (Join-Path $src 'common.h') -Pattern 'APP_VERSION_A = "([^"]+)"' | Select-Object -First 1
if (-not $versionLine) { throw 'APP_VERSION_A was not found in src/common.h' }
$appVersion = $versionLine.Matches[0].Groups[1].Value
$fileVersion = $appVersion.Replace('.', ',')
$linkFlags = @('-municode', '-mwindows', '-s')

$devkit = $env:W64DEVKIT
if (-not $devkit) { $devkit = 'C:\tools-temp\w64devkit' }
$cxx = Join-Path $devkit 'bin\g++.exe'
$windres = Join-Path $devkit 'bin\windres.exe'
if (-not (Test-Path $cxx)) {
    throw "g++ was not found at $cxx. Set W64DEVKIT to a w64devkit folder."
}

New-Item -ItemType Directory -Force -Path $out, $obj | Out-Null
# WebView2Loader.dll is the only runtime file the embedded Chromium surface
# needs beside the executable. The Microsoft runtime itself is installed
# machine-wide; this loader is shipped with the app.
$webviewLoader = Join-Path $webview 'x64\WebView2Loader.dll'
if (-not (Test-Path $webviewLoader)) {
    throw "WebView2Loader.dll was not found at $webviewLoader"
}
Copy-Item -Force $webviewLoader (Join-Path $out 'WebView2Loader.dll')
# 10.0.0: seasonal art ships beside the exe (same WebP files as the website).
$seasonalDir = Join-Path $root 'assets\seasonal'
if (Test-Path $seasonalDir) {
    $seasonalOut = Join-Path $out 'assets\seasonal'
    New-Item -ItemType Directory -Force -Path $seasonalOut | Out-Null
    Copy-Item -Force (Join-Path $seasonalDir '*') $seasonalOut
}
if ($Clean) {
    Remove-Item -Recurse -Force (Join-Path $obj '*') -ErrorAction SilentlyContinue
}

$commonFlags = @(
    '-std=c++20', '-O2', '-DNDEBUG', '-DUNICODE', '-D_UNICODE', '-DWIN32_LEAN_AND_MEAN',
    '-DDISCORD_WINDOWS', '-fno-strict-aliasing', '-Wno-unknown-pragmas',
    "-I$src", "-I$vendor\include", "-I$vendor\thirdparty\rapidjson", "-I$vendor\tweetnacl",
    "-I$webview\include"
)
if ($isQa) { $commonFlags += '-DATC24_QA_BUILD=1' }
$libs = @(
    '-ld2d1', '-ldwrite', '-lwindowscodecs', '-ldwmapi', '-lwinhttp', '-lcrypt32', '-lbcrypt',
    '-lole32', '-loleaut32', '-luuid', '-lshell32', '-lshlwapi', '-luser32', '-lgdi32',
    '-ladvapi32', '-lpsapi', '-lcomdlg32', '-lws2_32', '-lsapi', '-lwinmm', '-static-libgcc', '-static-libstdc++'
)

function Compile([string]$source, [string]$name) {
    $object = Join-Path $obj "$name.o"
    $full = $source
    if (-not (Test-Path $full)) { $full = Join-Path $src $source }
    Write-Host "  CXX $name"
    & $cxx @commonFlags -c $full -o $object
    if ($LASTEXITCODE -ne 0) { throw "Compilation failed: $source" }
    return $object
}

function Resource([string]$name, [string]$manifestName, [string]$iconPath, [string]$logoPath) {
    $rc = Join-Path $obj "$name.rc"
    $iconRc = $iconPath.Replace('\', '/')
    $logoRc = $logoPath.Replace('\', '/')
    $mapRc = (Join-Path $root 'assets\charts\world.png').Replace('\', '/')
    $mapLine = ''
    if ($name -eq 'atc24app') { $mapLine = "`r`n3 RCDATA `"$mapRc`"" }
    $meta = @{
        'atc24app' = @('ATC24 Radar Desktop', 'ATC24Radar.exe', 'ATC24Radar')
        'atc24installer' = @('ATC24 Radar Installer', 'ATC24RadarInstaller.exe', 'ATC24RadarInstaller')
        'atc24updater' = @('ATC24 Radar Updater', 'ATC24RadarUpdater.exe', 'ATC24RadarUpdater')
        'atc24uninstaller' = @('ATC24 Radar Uninstaller', 'ATC24Uninstaller.exe', 'ATC24Uninstaller')
    }
    $entry = $meta[$name]
    if (-not $entry) { $entry = @('ATC24 Radar', "$name.exe", $name) }
    $description = $entry[0]
    $original = $entry[1]
    $internal = $entry[2]
    $versionBlock = @"
#include <windows.h>
VS_VERSION_INFO VERSIONINFO
FILEVERSION $fileVersion
PRODUCTVERSION $fileVersion
FILEFLAGSMASK 0x3fL
FILEFLAGS 0x0L
FILEOS VOS_NT_WINDOWS32
FILETYPE VFT_APP
FILESUBTYPE 0x0L
BEGIN
    BLOCK "StringFileInfo"
    BEGIN
        BLOCK "040904b0"
        BEGIN
            VALUE "CompanyName", "ATASOFT"
            VALUE "FileDescription", "$description"
            VALUE "FileVersion", "$appVersion"
            VALUE "InternalName", "$internal"
            VALUE "LegalCopyright", "ATASOFT - GPL-3.0"
            VALUE "OriginalFilename", "$original"
            VALUE "ProductName", "ATC24 Radar"
            VALUE "ProductVersion", "$appVersion"
        END
    END
    BLOCK "VarFileInfo"
    BEGIN
        VALUE "Translation", 0x409, 1200
    END
END
"@
    $content = $versionBlock + "`r`n1 ICON `"$iconRc`"`r`n1 24 `"$manifestName`"`r`n2 RCDATA `"$logoRc`"$mapLine`r`n"
    [System.IO.File]::WriteAllText($rc, $content)
    $res = Join-Path $obj "$name.res.o"
    Push-Location $src
    & $windres --input $rc --output $res
    Pop-Location
    if ($LASTEXITCODE -ne 0) { throw "windres failed: $name" }
    return $res
}

$icon = Join-Path $root 'app.ico'
$logo = Join-Path $project 'logo.png'
if (-not (Test-Path $logo)) { throw "The brand logo was not found at $logo" }
if (-not (Test-Path $icon)) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'make-icon.ps1') | Out-Null
}
$tweetVendor = Join-Path $root 'vendor\tweetnacl'
$tweetSrc = Join-Path $tweetVendor 'tweetnacl.c'
$tweetObj = Join-Path $obj 'tweetnacl.o'
Write-Host '  CC  tweetnacl'
& $cxx '-std=c99' '-O2' '-DNDEBUG' "-I$tweetVendor" '-x' 'c' '-c' $tweetSrc '-o' $tweetObj
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: tweetnacl.c' }

# The two headers below are generated from the website's rule/data modules.
# Run the generators in every build so a JS threshold change cannot compile
# against a stale C++ copy.
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw 'Node.js is required to generate the shared traffic headers.' }
& $node.Source (Join-Path $project 'tools/build-traffic-rules-cpp.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: traffic_rules.h generator' }
& $node.Source (Join-Path $project 'tools/build-runway-data-cpp.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: runway_data.h generator' }
# ONE airport layout file feeds both apps. Regenerate it from the published
# charts on every build, so a chart edit cannot leave a stale layout behind.
& $node.Source (Join-Path $project 'tools/build-airport-layouts.mjs') | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: airport-layouts.json generator' }
# Clean gold radar charts + page->world placements + desktop labels are derived
# from the untouched originals and the layout JSON above.
& $node.Source (Join-Path $project 'tools/build-radar-charts.mjs') | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: radar charts generator' }
& $node.Source (Join-Path $project 'tools/build-ground-charts-cpp.mjs') | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Compilation failed: ground charts C++ generator' }

$baseObjects = @($tweetObj)
$baseObjects += Compile (Join-Path $src 'common.cpp') 'common'
$baseObjects += Compile (Join-Path $src 'ui.cpp') 'ui'
$baseObjects += Compile (Join-Path $src 'manifest_verify.cpp') 'manifest_verify'

if ($effectiveTarget -eq 'app' -or $effectiveTarget -eq 'all') {
    $objects = @($baseObjects)
    $objects += Compile (Join-Path $src 'browser_url.cpp') 'browser_url'
    $objects += Compile (Join-Path $src 'browser.cpp') 'browser'
    $objects += Compile (Join-Path $src 'client.cpp') 'client'
    $objects += Compile (Join-Path $src 'media.cpp') 'media'
    $objects += Compile (Join-Path $src 'presence.cpp') 'presence'
    $objects += Compile (Join-Path $src 'planner_data.cpp') 'planner_data'
    $objects += Compile (Join-Path $src 'layout_data.cpp') 'layout_data'
    $objects += Compile (Join-Path $src 'flightplan.cpp') 'flightplan'
    $objects += Compile (Join-Path $src 'radar.cpp') 'radar'
    foreach ($name in @('radar_data', 'radar_geo', 'radar_scope', 'radar_traffic', 'radar_flightplan', 'radar_panel')) {
        $objects += Compile (Join-Path $src "$name.cpp") $name
    }
    $objects += Compile (Join-Path $src 'traffic.cpp') 'traffic'
    $objects += Compile (Join-Path $src 'runway_queue.cpp') 'runway_queue'
    $objects += Compile (Join-Path $src 'pages.cpp') 'pages'
    foreach ($name in @('pages_helpers', 'pages_panels', 'pages_overlays', 'pages_settings', 'pages_pane_board', 'pages_pane_planner', 'pages_pane_desk', 'pages_pane_tools', 'pages_ground')) {
        $objects += Compile (Join-Path $src "$name.cpp") $name
    }
    $objects += Compile (Join-Path $src 'extras.cpp') 'extras'
    $objects += Compile (Join-Path $src 'parity_features.cpp') 'parity_features'
    foreach ($name in @('v101_features', 'v101_whatif', 'v101_declutter', 'v101_strips', 'v101_profiles', 'v101_events', 'v101_taxi', 'v101_atis', 'v101_stats', 'v101_training')) {
        $objects += Compile (Join-Path $src "$name.cpp") $name
    }
    $objects += Compile (Join-Path $src 'pages_v101.cpp') 'pages_v101'
    foreach ($name in @('v101_pages_whatif', 'v101_pages_declutter', 'v101_pages_strips', 'v101_pages_profiles', 'v101_pages_events', 'v101_pages_taxi', 'v101_pages_atis', 'v101_pages_stats', 'v101_pages_training')) {
        $objects += Compile (Join-Path $src "$name.cpp") $name
    }
    $objects += Compile (Join-Path $src 'shift_desk.cpp') 'shift_desk'
    $objects += Compile (Join-Path $src 'shell.cpp') 'shell'
    $objects += Compile (Join-Path $src 'app_prefs.cpp') 'app_prefs'
    $objects += Compile (Join-Path $src 'app_selftest.cpp') 'app_selftest'
    $objects += Compile (Join-Path $src 'app.cpp') 'app'
    foreach ($name in @('app_helpers', 'app_state', 'app_net', 'app_frame', 'app_audio', 'app_alerts', 'app_notifications', 'app_actions', 'app_input', 'app_panels')) {
        $objects += Compile (Join-Path $src "$name.cpp") $name
    }
    $objects += Compile (Join-Path $src 'main.cpp') 'main'
    foreach ($name in @('discord_rpc', 'rpc_connection', 'serialization', 'connection_win', 'discord_register_win')) {
        $objects += Compile (Join-Path $vendor "src\$name.cpp") "discord_$name"
    }
    $res = Resource 'atc24app' 'app.manifest' $icon $logo
    $exe = Join-Path $out 'ATC24Radar.exe'
    Write-Host '  LINK ATC24Radar.exe'
    & $cxx @objects $res @linkFlags '-o' $exe @libs
    if ($LASTEXITCODE -ne 0) { throw 'Link failed: ATC24Radar.exe' }
    # The app loads this exact file at startup. The website reads the same one.
    Copy-Item -Force (Join-Path $project 'public/assets/maps/airport-layouts.json') (Join-Path $out 'airport-layouts.json')
}

if ($effectiveTarget -eq 'installer' -or $effectiveTarget -eq 'all') {
    $objects = @($baseObjects)
    $objects += Compile (Join-Path $src 'installer.cpp') 'installer'
    $installerManifest = if ($isQa) { 'installer.qa.manifest' } else { 'installer.manifest' }
    $res = Resource 'atc24installer' $installerManifest $icon $logo
    $exe = Join-Path $out 'ATC24RadarInstaller.exe'
    Write-Host '  LINK ATC24RadarInstaller.exe'
    & $cxx @objects $res @linkFlags '-o' $exe @libs
    if ($LASTEXITCODE -ne 0) { throw 'Link failed: ATC24RadarInstaller.exe' }
}

if ($effectiveTarget -eq 'updater' -or $effectiveTarget -eq 'all') {
    $objects = @($baseObjects)
    $objects += Compile (Join-Path $src 'updater.cpp') 'updater'
    $res = Resource 'atc24updater' 'updater.manifest' $icon $logo
    $exe = Join-Path $out 'ATC24RadarUpdater.exe'
    Write-Host '  LINK ATC24RadarUpdater.exe'
    & $cxx @objects $res @linkFlags '-o' $exe @libs
    if ($LASTEXITCODE -ne 0) { throw 'Link failed: ATC24RadarUpdater.exe' }
}

if ($effectiveTarget -eq 'uninstaller' -or $effectiveTarget -eq 'all') {
    $objects = @($baseObjects)
    $objects += Compile (Join-Path $src 'uninstaller.cpp') 'uninstaller'
    $uninstallerManifest = if ($isQa) { 'uninstaller.qa.manifest' } else { 'uninstaller.manifest' }
    $res = Resource 'atc24uninstaller' $uninstallerManifest $icon $logo
    $exe = Join-Path $out 'ATC24Uninstaller.exe'
    Write-Host '  LINK ATC24Uninstaller.exe'
    & $cxx @objects $res @linkFlags '-o' $exe @libs
    if ($LASTEXITCODE -ne 0) { throw 'Link failed: ATC24Uninstaller.exe' }
}

if ($SignThumbprint) {
    $signtool = Get-ChildItem (Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10\bin') -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
    if (-not $signtool) { throw 'signtool.exe was not found in the Windows 10/11 SDK' }
    foreach ($name in @('ATC24Radar.exe', 'ATC24RadarInstaller.exe', 'ATC24RadarUpdater.exe', 'ATC24Uninstaller.exe')) {
        $file = Join-Path $out $name
        if (-not (Test-Path $file)) { continue }
        Write-Host "  SIGN $name"
        & $signtool.FullName sign /sha1 $SignThumbprint /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 $file
        if ($LASTEXITCODE -ne 0) { throw "Signing failed: $name" }
        & $signtool.FullName verify /pa /v $file | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Signature verification failed: $name" }
    }
}

Write-Host "Built into $out"
