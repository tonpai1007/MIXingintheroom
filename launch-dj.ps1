# Launch the YouTube DJ app and open it in the default browser.
# Used by the desktop shortcut; avoids a visible console window.
param([int]$Port = 8765)

$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = "http://127.0.0.1:$Port"

$healthy = $false
try {
  $r = Invoke-WebRequest -UseBasicParsing "$url/api/health" -TimeoutSec 2
  $healthy = $r.StatusCode -eq 200
} catch {}

if (-not $healthy) {
  $dist = Join-Path $root "frontend\dist\index.html"
  if (-not (Test-Path $dist)) {
    Push-Location (Join-Path $root "frontend")
    npm run build | Out-Null
    Pop-Location
  }

  $out = Join-Path $env:TEMP "youtubedj-backend.out.log"
  $err = Join-Path $env:TEMP "youtubedj-backend.err.log"
  Start-Process -FilePath "python" `
    -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", $Port `
    -WorkingDirectory (Join-Path $root "backend") `
    -WindowStyle Hidden `
    -RedirectStandardOutput $out -RedirectStandardError $err

  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Milliseconds 250
    try {
      $r = Invoke-WebRequest -UseBasicParsing "$url/api/health" -TimeoutSec 2
      if ($r.StatusCode -eq 200) { break }
    } catch {}
  }
}

Start-Process $url
