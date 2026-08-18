# build_and_zip.ps1
# Automates compiling the React frontend, updating extension assets, and creating the umbra_pass.xpi archive.

# 1. Compile the React build
Write-Host "Compiling React build..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) {
    Write-Error "React compilation failed!"
    Exit 1
}

# 2. Set Paths
$projectRoot = $PSScriptRoot
$distAssets = Join-Path $projectRoot "dist\assets"
$distHtml = Join-Path $projectRoot "dist\index.html"
$extAssets = Join-Path $projectRoot "extension\assets"
$extPopup = Join-Path $projectRoot "extension\popup.html"
$zipPath = Join-Path $projectRoot "umbra_pass.xpi"
$sourceDir = Join-Path $projectRoot "extension"

# 3. Clear old extension assets
Write-Host "Clearing old extension assets..." -ForegroundColor Cyan
if (Test-Path $extAssets) {
    Remove-Item (Join-Path $extAssets "*") -Force -Recurse
} else {
    New-Item -ItemType Directory -Path $extAssets -Force | Out-Null
}

# 4. Copy new assets
Write-Host "Copying compiled assets to extension..." -ForegroundColor Cyan
Copy-Item (Join-Path $distAssets "*") $extAssets -Force

# 5. Copy index.html to popup.html and wallpaper assets
Write-Host "Updating popup.html and wallpaper assets..." -ForegroundColor Cyan
if (Test-Path $extPopup) { Remove-Item $extPopup -Force }
Copy-Item $distHtml $extPopup -Force

$distBg = Join-Path $projectRoot "public\bg"
$extBg = Join-Path $projectRoot "extension\bg"
if (Test-Path $distBg) {
    if (-not (Test-Path $extBg)) { New-Item -ItemType Directory -Path $extBg -Force | Out-Null }
    Copy-Item (Join-Path $distBg "*") $extBg -Force -Recurse
}

# 6. Build the zip archive
Write-Host "Creating umbra_pass.xpi archive..." -ForegroundColor Cyan
Add-Type -AssemblyName System.IO.Compression.FileSystem

if (Test-Path $zipPath) {
    Remove-Item $zipPath -Force
}

$archive = [System.IO.Compression.ZipFile]::Open($zipPath, 'Create')
$files = Get-ChildItem -Path $sourceDir -Recurse -File

foreach ($file in $files) {
    $relPath = $file.FullName.Substring($sourceDir.Length + 1).Replace('\', '/')
    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, $relPath)
    Write-Host "Archived: $relPath" -ForegroundColor DarkGray
}

$archive.Dispose()
Write-Host "SUCCESS: umbra_pass.xpi successfully created at $zipPath" -ForegroundColor Green
