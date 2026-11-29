Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$source = Join-Path $root 'logo.png.png'
$output = Join-Path $root 'logo.png'

# The brand is the original transparent radar + ATC24 | Radar artwork. The
# source copy is kept untouched as logo.png.png so this helper can restore the
# web asset after an older build replaced it with a generated glyph.
if (-not (Test-Path $source)) {
    throw "Original logo source not found: $source"
}
Copy-Item -LiteralPath $source -Destination $output -Force
Write-Output "logo=$output"
