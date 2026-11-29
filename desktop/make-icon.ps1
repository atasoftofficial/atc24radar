Add-Type -AssemblyName System.Drawing

$ErrorActionPreference = 'Stop'
$assets = Join-Path $PSScriptRoot 'assets'
$root = Split-Path $PSScriptRoot -Parent
New-Item -ItemType Directory -Force -Path $assets | Out-Null

# The original brand sheet is 2172x724; its radar badge occupies this square.
# Crop that badge instead of drawing the retired gold plane glyph, so the
# executable icon and the in-app mark stay identical to the website logo.
$sourcePath = Join-Path $root 'logo.png.png'
if (-not (Test-Path $sourcePath)) {
    throw "Original logo source not found: $sourcePath"
}
$sourceImage = [System.Drawing.Image]::FromFile($sourcePath)
$mark = New-Object System.Drawing.Bitmap(400, 400)
$graphics = [System.Drawing.Graphics]::FromImage($mark)
$graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$sourceRect = New-Object System.Drawing.Rectangle(140, 150, 400, 400)
$targetRect = New-Object System.Drawing.Rectangle(0, 0, 400, 400)
$graphics.DrawImage($sourceImage, $targetRect, $sourceRect, [System.Drawing.GraphicsUnit]::Pixel)
$graphics.Dispose()
$sourceImage.Dispose()

$markPath = Join-Path $assets 'logo-mark.png'
$mark.Save($markPath, [System.Drawing.Imaging.ImageFormat]::Png)

# ICO container with one 256x256 PNG entry (supported by Windows Vista+).
$iconBitmap = New-Object System.Drawing.Bitmap(256, 256)
$iconGraphics = [System.Drawing.Graphics]::FromImage($iconBitmap)
$iconGraphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$iconGraphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$iconGraphics.DrawImage($mark, (New-Object System.Drawing.Rectangle(0, 0, 256, 256)))
$iconGraphics.Dispose()
$iconPath = Join-Path $PSScriptRoot 'app.ico'
$iconBitmap.Save($iconPath, [System.Drawing.Imaging.ImageFormat]::Png)
$iconBitmap.Dispose()
$mark.Dispose()

$png = [System.IO.File]::ReadAllBytes($iconPath)
$stream = New-Object System.IO.MemoryStream
$writer = New-Object System.IO.BinaryWriter($stream)
$writer.Write([UInt16]0)
$writer.Write([UInt16]1)
$writer.Write([UInt16]1)
$writer.Write([Byte]0)
$writer.Write([Byte]0)
$writer.Write([Byte]0)
$writer.Write([Byte]0)
$writer.Write([UInt16]1)
$writer.Write([UInt16]32)
$writer.Write([UInt32]$png.Length)
$writer.Write([UInt32]22)
$writer.Write($png)
$writer.Flush()
[System.IO.File]::WriteAllBytes($iconPath, $stream.ToArray())
$writer.Dispose()
$stream.Dispose()
Write-Output "mark=$markPath icon=$iconPath"
