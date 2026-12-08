# Start the MIXintheroom backend (which also serves the built frontend).
# Usage:
#   .\run.ps1            # serve existing frontend/dist
#   .\run.ps1 -Build     # rebuild the frontend first
#   .\run.ps1 -Port 9000 # pick another port
param(
  [switch]$Build,
  [int]$Port = 8765
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path

if ($Build) {
  Push-Location (Join-Path $root "frontend")
  try { npm run build } finally { Pop-Location }
}

if (-not (Test-Path (Join-Path $root "frontend\dist\index.html"))) {
  Write-Host "frontend/dist is missing - run again with -Build." -ForegroundColor Yellow
}

Push-Location (Join-Path $root "backend")
try {
  python -m uvicorn main:app --host 127.0.0.1 --port $Port
} finally {
  Pop-Location
}
