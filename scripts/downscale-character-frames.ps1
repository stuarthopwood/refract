# Downscales the Personal Agent character kit frames to 512 x 512 RGBA PNGs (spec 152, T301).
# Usage: powershell -NoProfile -File scripts/downscale-character-frames.ps1 -InputDir <dir holding skippy_hybrid_*_alpha.png>
param(
  [Parameter(Mandatory = $true)][string]$InputDir,
  [string]$OutputDir = ''
)

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
if (-not $OutputDir) {
  $OutputDir = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\src\renderer\features\character\assets'
}
$size = 512
$frames = 'idle', 'working', 'thinking', 'excited', 'surprised', 'concerned'
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$outRoot = (Resolve-Path $OutputDir).Path

foreach ($frame in $frames) {
  $source = Join-Path $InputDir "skippy_hybrid_${frame}_alpha.png"
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $source).Hash
  $image = [System.Drawing.Image]::FromFile($source)
  $sourceWidth = $image.Width
  $sourceHeight = $image.Height
  $bitmap = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    try {
      $graphics.Clear([System.Drawing.Color]::Transparent)
      $graphics.CompositingMode = [System.Drawing.Drawing2D.CompositingMode]::SourceCopy
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
      $attributes = New-Object System.Drawing.Imaging.ImageAttributes
      $attributes.SetWrapMode([System.Drawing.Drawing2D.WrapMode]::TileFlipXY)
      $dest = New-Object System.Drawing.Rectangle(0, 0, $size, $size)
      $graphics.DrawImage($image, $dest, 0, 0, $image.Width, $image.Height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
    } finally { $graphics.Dispose() }
    $target = Join-Path $outRoot "$frame.png"
    $bitmap.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $bitmap.Dispose()
    $image.Dispose()
  }
  $length = (Get-Item -LiteralPath $target).Length
  Write-Output ("{0}  sha256={1}  source={2}x{3}  output={4} bytes" -f $frame, $hash, $sourceWidth, $sourceHeight, $length)
}
