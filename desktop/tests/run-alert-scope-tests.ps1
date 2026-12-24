$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$src = Join-Path $root 'desktop\src'
$test = Join-Path $PSScriptRoot 'alert_scope_test.cpp'
$out = Join-Path $env:TEMP 'atc24-alert-scope-tests.exe'
$cxx = 'C:\tools-temp\w64devkit\bin\g++.exe'
if (-not (Test-Path $cxx)) {
    $cxx = (Get-Command g++ -ErrorAction SilentlyContinue).Source
}
if (-not $cxx) { throw 'g++ not found' }
& $cxx -std=c++17 -O1 "-I$src" $test (Join-Path $src 'traffic.cpp') -o $out
if ($LASTEXITCODE -ne 0) { Write-Error 'alert scope test compile failed'; exit 1 }
& $out
exit $LASTEXITCODE
