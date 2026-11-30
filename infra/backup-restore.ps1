# MediCore Backup & Restore Validation Script (Windows PowerShell)
param(
  [string]$DataDir = ".\backend\data\medicore-pg",
  [string]$BackupDir = ".\backups"
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$archive = Join-Path $BackupDir "medicore-backup-$timestamp.zip"

if (Test-Path $DataDir) {
  Compress-Archive -Path "$DataDir\*" -DestinationPath $archive -Force
  Write-Host "Backup created: $archive"

  # Restore validation into temp directory
  $verifyDir = Join-Path $BackupDir "verify-$timestamp"
  Expand-Archive -Path $archive -DestinationPath $verifyDir -Force
  $count = (Get-ChildItem -Path $verifyDir -Recurse | Measure-Object).Count
  Remove-Item -Path $verifyDir -Recurse -Force
  if ($count -gt 0) {
    Write-Host "Restore validation PASSED ($count files verified)."
  } else {
    throw "Restore validation FAILED: archive empty."
  }
} else {
  Write-Host "No local data directory found at $DataDir; run setup.bat first."
}
