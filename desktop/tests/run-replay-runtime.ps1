$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$src = Join-Path $root 'desktop\src'
$test = Join-Path $PSScriptRoot 'replay_runtime_cli.cpp'
$out = Join-Path $env:TEMP 'atc24-replay-runtime.exe'
$cxx = 'C:\tools-temp\w64devkit\bin\g++.exe'
if (-not (Test-Path $cxx)) {
    $cxx = (Get-Command g++ -ErrorAction SilentlyContinue).Source
}
if (-not $cxx) { throw 'g++ not found' }

$origin = 'http://127.0.0.1:8126'
$server = $null
$up = $false
try {
    $probe = Invoke-WebRequest -UseBasicParsing -Uri "$origin/api-session.php" -TimeoutSec 1
    $up = $probe.StatusCode -gt 0
} catch {
    $status = $null
    if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    $up = ($status -eq 401)
}
if (-not $up) {
    $server = Start-Process -FilePath 'php' -ArgumentList '-S', '127.0.0.1:8126', 'tools/dev-router.php' `
        -WorkingDirectory $root -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 30 -and -not $up; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $probe = Invoke-WebRequest -UseBasicParsing -Uri "$origin/api-session.php" -TimeoutSec 1
            $up = $probe.StatusCode -gt 0
        } catch {
            if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { $up = $true }
        }
    }
}

try {
    if (-not $up) { throw 'local ATC24 dev server did not start on 127.0.0.1:8126' }
    $seedJson = & php (Join-Path $root 'tools\seed-replay-runtime.php')
    if ($LASTEXITCODE -ne 0) { throw 'seed-replay-runtime.php failed' }
    $seed = $seedJson | ConvertFrom-Json
    if (-not $seed.ok) { throw 'seed did not return ok' }

    $libs = @(
        '-lwindowscodecs', '-lole32', '-loleaut32', '-luuid', '-lshell32', '-lshlwapi',
        '-lwinhttp', '-lcrypt32', '-lbcrypt', '-luser32', '-lgdi32', '-ladvapi32',
        '-lpsapi', '-lws2_32', '-lwinmm', '-static-libgcc', '-static-libstdc++'
    )
    & $cxx -std=c++17 -O1 "-I$src" $test (Join-Path $src 'client.cpp') (Join-Path $src 'common.cpp') -o $out @libs
    if ($LASTEXITCODE -ne 0) { Write-Error 'replay runtime test compile failed'; exit 1 }

    $env:ATC24_QA_ORIGIN = [string]$seed.origin
    $env:ATC24_QA_TOKEN = [string]$seed.token
    $env:ATC24_QA_CALLSIGN = [string]$seed.callsign
    Write-Host ("seeded {0} at {1}..{2} ({3} samples), UTC date {4} hour {5}" -f $seed.callsign, $seed.from, $seed.to, $seed.samples, $seed.date, $seed.hour)
    & $out
    $code = $LASTEXITCODE
    Remove-Item Env:ATC24_QA_ORIGIN, Env:ATC24_QA_TOKEN, Env:ATC24_QA_CALLSIGN -ErrorAction SilentlyContinue
    exit $code
} finally {
    if ($server -and -not $server.HasExited) {
        Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
    }
}
