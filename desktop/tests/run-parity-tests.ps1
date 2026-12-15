$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$src = Join-Path $root 'desktop\src'
$test = Join-Path $PSScriptRoot 'parity_features_test.cpp'
$out = Join-Path $env:TEMP 'atc24-parity-tests.exe'
$cxx = 'C:\tools-temp\w64devkit\bin\g++.exe'
if (-not (Test-Path $cxx)) {
    $cxx = (Get-Command g++ -ErrorAction SilentlyContinue).Source
}
if (-not $cxx) { throw 'g++ not found' }
$libs = @(
    '-lwindowscodecs', '-lole32', '-loleaut32', '-luuid', '-lshell32', '-lshlwapi',
    '-lwinhttp', '-lcrypt32', '-lbcrypt', '-luser32', '-lgdi32', '-ladvapi32',
    '-lpsapi', '-lws2_32', '-lwinmm', '-static-libgcc', '-static-libstdc++'
)
& $cxx -std=c++17 -O1 "-I$src" $test (Join-Path $src 'parity_features.cpp') (Join-Path $src 'common.cpp') -o $out @libs
if ($LASTEXITCODE -ne 0) { Write-Error 'parity test compile failed'; exit 1 }
& $out
exit $LASTEXITCODE
