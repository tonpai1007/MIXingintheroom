# Launch the MIXintheroom app from a desktop shortcut.
# Default: built app on :8765. -Dev: Vite dev server on :5173 with /api proxied.
param([int]$Port = 8765, [switch]$Dev)

$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$url = "http://127.0.0.1:$Port"
$openUrl = $url

function Test-Url {
  param([string]$Target)
  try {
    return (Invoke-WebRequest -UseBasicParsing $Target -TimeoutSec 2).StatusCode -eq 200
  } catch {
    return $false
  }
}

if (-not (Test-Url "$url/api/health")) {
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
    if (Test-Url "$url/api/health") { break }
  }
}

if ($Dev) {
  $devUrl = "http://127.0.0.1:5173"
  if (-not (Test-Url $devUrl)) {
    $npmCmd = Join-Path (Split-Path (Get-Command npm).Source) "npm.cmd"
    if (-not (Test-Path $npmCmd)) { $npmCmd = "npm.cmd" }
    $out = Join-Path $env:TEMP "youtubedj-vite.out.log"
    $err = Join-Path $env:TEMP "youtubedj-vite.err.log"
    Start-Process -FilePath $npmCmd `
      -ArgumentList "run", "dev", "--", "--host", "127.0.0.1" `
      -WorkingDirectory (Join-Path $root "frontend") `
      -WindowStyle Hidden `
      -RedirectStandardOutput $out -RedirectStandardError $err

    for ($i = 0; $i -lt 120; $i++) {
      Start-Sleep -Milliseconds 250
      if (Test-Url $devUrl) { break }
    }
  }
  $openUrl = $devUrl
}

Start-Process $openUrl
