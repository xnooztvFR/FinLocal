param(
    [Parameter(Mandatory = $true)]
    [string]$Version
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$ver = $Version.TrimStart('v')

Write-Host "1/4 Build UI..." -ForegroundColor Cyan
Push-Location (Join-Path $root "ui")
npm run build
Pop-Location

Write-Host "2/4 Tests unitaires..." -ForegroundColor Cyan
dotnet test (Join-Path $root "tests\FinLocal.Tests\FinLocal.Tests.csproj") -c Release

Write-Host "3/4 Publish self-contained win-x64..." -ForegroundColor Cyan
$pubDir = Join-Path $root "publish"
if (Test-Path $pubDir) { Remove-Item -Recurse -Force $pubDir }
dotnet publish (Join-Path $root "src\FinLocal.Desktop\FinLocal.Desktop.csproj") `
    -c Release -r win-x64 --self-contained true `
    -p:PublishReadyToRun=true `
    -p:Version=$ver -o $pubDir

Write-Host "4/4 Packaging Velopack..." -ForegroundColor Cyan
if (-not (Get-Command vpk -ErrorAction SilentlyContinue)) {
    dotnet tool install -g vpk --version 1.2.161
}
$outDir = Join-Path $root "Releases"
$iconPath = Join-Path $root "src\FinLocal.Desktop\Assets\finlocal.ico"
vpk pack --packId FinLocal --packTitle FinLocal --packVersion $ver --packDir $pubDir --mainExe FinLocal.exe --icon $iconPath --outputDir $outDir

Write-Host "Terminé ! Installeur généré dans : $outDir\FinLocal-win-Setup.exe" -ForegroundColor Green
