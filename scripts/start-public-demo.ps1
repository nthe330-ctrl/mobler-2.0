$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$backend = Join-Path $root 'backend'
$demoData = Join-Path $backend 'data-public-demo'
$logs = Join-Path $demoData 'logs'
$stateFile = Join-Path $demoData 'processes.json'
$ports = @(5300, 5317, 5318, 5319)

if (Test-Path -LiteralPath $stateFile) {
  throw "Demo state already exists at $stateFile. Stop the demo before starting it again."
}

foreach ($port in $ports) {
  $listener = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
  if ($listener) { throw "Port $port is already in use; no demo process was started." }
}

New-Item -ItemType Directory -Path $logs -Force | Out-Null
$secretBytes = New-Object byte[] 48
[Security.Cryptography.RandomNumberGenerator]::Fill($secretBytes)
$jwtSecret = [Convert]::ToBase64String($secretBytes)
$started = [System.Collections.Generic.List[object]]::new()

function Start-DemoProcess([string]$name, [string]$file, [string[]]$arguments, [string]$workingDirectory) {
  $stdout = Join-Path $logs "$name.out.log"
  $stderr = Join-Path $logs "$name.err.log"
  $commandLine = ($arguments | ForEach-Object {
    if ($_ -match '[\s"]') { '"' + ($_ -replace '"', '\"') + '"' } else { $_ }
  }) -join ' '
  $process = Start-Process -FilePath $file -ArgumentList $commandLine -WorkingDirectory $workingDirectory `
    -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  $started.Add([pscustomobject]@{ name = $name; pid = $process.Id; startedUtc = [DateTimeOffset]::UtcNow.ToString('o') })
}

try {
  $env:PORT = '5300'
  $env:HOST = '127.0.0.1'
  $env:DATA_DIR = $demoData
  $env:JWT_SECRET = $jwtSecret
  $env:NODE_ENV = 'production'
  $env:LOCALITY_WORKER_ENABLED = 'false'
  $env:CORS_ORIGINS = 'http://localhost:5317,http://localhost:5318,http://localhost:5319'
  $env:API_PROXY_TARGET = 'http://127.0.0.1:5300'

  Start-DemoProcess 'api' 'node.exe' @((Join-Path $backend 'dist/server.cjs')) $backend

  $health = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    try {
      $response = Invoke-WebRequest -Uri 'http://127.0.0.1:5300/api/health' -TimeoutSec 2 -UseBasicParsing
      if ($response.StatusCode -eq 200) { $health = $true; break }
    } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $health) { throw 'The isolated demo API did not become ready.' }

  $vite = Join-Path $root 'node_modules/vite/bin/vite.js'
  Start-DemoProcess 'customer' 'node.exe' @($vite, 'preview', '--config', 'apps/customer/vite.config.ts', '--host', '127.0.0.1', '--port', '5317', '--strictPort') $root
  Start-DemoProcess 'shop' 'node.exe' @($vite, 'preview', '--config', 'apps/shop/vite.config.ts', '--host', '127.0.0.1', '--port', '5318', '--strictPort') $root
  Start-DemoProcess 'admin' 'node.exe' @($vite, 'preview', '--config', 'apps/admin/vite.config.ts', '--host', '127.0.0.1', '--port', '5319', '--strictPort') $root

  $started | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8
  Write-Output 'Isolated demo started:'
  Write-Output '  Customer: http://localhost:5317'
  Write-Output '  Shop:     http://localhost:5318'
  Write-Output '  Admin:    http://localhost:5319'
  Write-Output '  API:      http://localhost:5300 (used through the app proxies)'
  Write-Output 'Demo database: backend/data-public-demo (seeded separately from backend/data).'
} catch {
  foreach ($entry in $started) { Stop-Process -Id $entry.pid -Force -ErrorAction SilentlyContinue }
  throw
} finally {
  Remove-Item Env:PORT, Env:HOST, Env:DATA_DIR, Env:JWT_SECRET, Env:NODE_ENV, Env:LOCALITY_WORKER_ENABLED, Env:CORS_ORIGINS, Env:API_PROXY_TARGET -ErrorAction SilentlyContinue
}
