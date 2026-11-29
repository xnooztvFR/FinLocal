$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

Write-Host "Démarrage de Vite (http://localhost:5175)..." -ForegroundColor Cyan
$vite = Start-Process -FilePath "npm.cmd" -ArgumentList "run", "dev" -WorkingDirectory (Join-Path $root "ui") -PassThru

try {
    Start-Sleep -Seconds 2
    Write-Host "Lancement de FinLocal en mode dev..." -ForegroundColor Green
    $env:FINLOCAL_DEV = "1"
    dotnet run --project (Join-Path $root "src\FinLocal.Desktop\FinLocal.Desktop.csproj") -- --dev
} finally {
    if ($vite -and -not $vite.HasExited) {
        Stop-Process -Id $vite.Id -Force -ErrorAction SilentlyContinue
    }
}
