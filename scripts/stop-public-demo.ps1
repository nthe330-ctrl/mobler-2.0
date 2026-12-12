$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$stateFile = Join-Path $root 'backend/data-public-demo/processes.json'
if (-not (Test-Path -LiteralPath $stateFile)) {
  Write-Output 'No isolated demo process list was found.'
  exit 0
}

$entries = Get-Content -LiteralPath $stateFile -Raw | ConvertFrom-Json
foreach ($entry in $entries) {
  $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($entry.pid)" -ErrorAction SilentlyContinue
  $startedAt = if ($entry.startedUtc -is [DateTime]) {
    $entry.startedUtc.ToUniversalTime()
  } else {
    [DateTimeOffset]::Parse($entry.startedUtc).UtcDateTime
  }
  $startedProcess = Get-Process -Id $entry.pid -ErrorAction SilentlyContinue
  $isRecent = $startedProcess -and [Math]::Abs(($startedProcess.StartTime.ToUniversalTime() - $startedAt).TotalSeconds) -lt 10
  if ($process -and $process.CommandLine -like "*$root*" -and $isRecent) {
    Stop-Process -Id $entry.pid -Force -ErrorAction SilentlyContinue
    Write-Output "Stopped demo $($entry.name)."
  }
}
Remove-Item -LiteralPath $stateFile -Force
Write-Output 'Demo database and logs remain in backend/data-public-demo for review or reset.'
