# Downscales the Personal Agent character art to 512 x 512 RGBA PNGs laid out as <OutputDir>/<id>/<frame>.png (spec 152).
# Usage: powershell -NoProfile -File scripts/downscale-character-frames.ps1 -SourceDir <dir holding <id>/<frame>.png>
# The source art spells the "excited" frame "excitied" for bot-1; that file is accepted and written as excited.png.
param(
  [Parameter(Mandatory = $true)][string]$SourceDir,
  [string]$OutputDir = ''
)

Add-Type -AssemblyName System.Drawing
$ErrorActionPreference = 'Stop'
if (-not $OutputDir) {
  $OutputDir = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\src\renderer\features\character\assets'
}
$size = 512
$characters = 'bot-1', 'bot-2', 'bot-3', 'bot-4', 'girl-1', 'holo-1'
$frames = 'idle', 'working', 'thinking', 'excited', 'surprised', 'concerned'
$misspelt = @{ 'excited' = 'excitied' }
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$outRoot = (Resolve-Path $OutputDir).Path

foreach ($id in $characters) {
  $outDir = Join-Path $outRoot $id
  New-Item -ItemType Directory -Force -Path $outDir | Out-Null
  foreach ($frame in $frames) {
    $source = Join-Path $SourceDir "$id\$frame.png"
    if (-not (Test-Path -LiteralPath $source) -and $misspelt.ContainsKey($frame)) {
      $source = Join-Path $SourceDir "$id\$($misspelt[$frame]).png"
    }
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
      $target = Join-Path $outDir "$frame.png"
      $bitmap.Save($target, [System.Drawing.Imaging.ImageFormat]::Png)
    } finally {
      $bitmap.Dispose()
      $image.Dispose()
    }
    $length = (Get-Item -LiteralPath $target).Length
    Write-Output ("{0}/{1}  sha256={2}  source={3}x{4}  output={5} bytes" -f $id, $frame, $hash, $sourceWidth, $sourceHeight, $length)
  }
}
