# QuantumIDE In-Place Update Script
# Updates the installed QuantumIDE.exe directly without reinstalling

$ErrorActionPreference = "Stop"

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  QUANTUMIDE IN-PLACE APPLICATION UPDATER" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

$installedDir = "$env:LOCALAPPDATA\Programs\QuantumIDE"
$targetAsar = "$installedDir\resources\app.asar"
$sourceAsar = "$PSScriptRoot\dist-electron\win-unpacked\resources\app.asar"
$exePath = "$installedDir\QuantumIDE.exe"

if (-not (Test-Path $targetAsar)) {
    Write-Host "Installed QuantumIDE not found at $installedDir" -ForegroundColor Yellow
    Write-Host "Checking if win-unpacked exists..." -ForegroundColor Yellow
    if (Test-Path "$PSScriptRoot\dist-electron\win-unpacked\QuantumIDE.exe") {
        Write-Host "Unpacked QuantumIDE is available at $PSScriptRoot\dist-electron\win-unpacked\QuantumIDE.exe" -ForegroundColor Green
        exit 0
    } else {
        Write-Host "Target not found. Run installer or build first." -ForegroundColor Red
        exit 1
    }
}

if (-not (Test-Path $sourceAsar)) {
    Write-Host "Updated package not found at $sourceAsar. Building package..." -ForegroundColor Yellow
    & npm run package:win
}

Write-Host "[1/4] Stopping active QuantumIDE processes..." -ForegroundColor Yellow
Get-Process -Name "QuantumIDE" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 800

# Terminate orphaned packaged backend node if still running
Get-CimInstance Win32_Process | Where-Object { 
    $_.CommandLine -match "QuantumIDE\\resources\\bin\\node\.exe" -or $_.CommandLine -match "quantumide-backend"
} | ForEach-Object { 
    Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue 
}
Start-Sleep -Milliseconds 500

Write-Host "[2/4] Backing up previous app.asar..." -ForegroundColor Cyan
Copy-Item -Path $targetAsar -Destination "$targetAsar.bak" -Force

Write-Host "[3/4] Installing update package directly to existing QuantumIDE..." -ForegroundColor Cyan
Copy-Item -Path $sourceAsar -Destination $targetAsar -Force
$newSize = (Get-Item $targetAsar).Length
Write-Host "Successfully replaced resources\app.asar ($newSize bytes)" -ForegroundColor Green

if (Test-Path "$PSScriptRoot\dist-electron\win-unpacked\resources\backend\server.js") {
    Copy-Item -Path "$PSScriptRoot\dist-electron\win-unpacked\resources\backend\server.js" -Destination "$installedDir\resources\backend\server.js" -Force
    Write-Host "Successfully updated resources\backend\server.js" -ForegroundColor Green
}

Write-Host "[4/4] Launching updated QuantumIDE..." -ForegroundColor Cyan
Start-Process -FilePath $exePath
Write-Host "QuantumIDE updated and launched successfully!" -ForegroundColor Green
Write-Host "==================================================" -ForegroundColor Cyan
