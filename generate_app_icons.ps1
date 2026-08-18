Add-Type -AssemblyName System.Drawing

$logoPath = "D:\web2\Umbra Pass\Umbra logos\Umbra Pass Logo.png"
if (-not (Test-Path $logoPath)) {
    Write-Error "Logo file not found at $logoPath"
    exit 1
}

$logo = [System.Drawing.Image]::FromFile($logoPath)

$canvasSize = 1024
$bmp = New-Object System.Drawing.Bitmap($canvasSize, $canvasSize)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality

$g.DrawImage($logo, 0, 0, $canvasSize, $canvasSize)

$baseIconPath = "D:\WEB2\Umbra Pass\src-tauri\icons\base_icon.png"
$bmp.Save($baseIconPath, [System.Drawing.Imaging.ImageFormat]::Png)

$g.Dispose()
$bmp.Dispose()
$logo.Dispose()

Write-Host "Base 1024x1024 icon generated from Umbra Pass Logo.png at $baseIconPath"
