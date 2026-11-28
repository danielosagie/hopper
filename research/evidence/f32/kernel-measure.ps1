param([Parameter(Mandatory=$true)][ValidateSet('baseline','bundle')][string]$Mode)
$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$area = "$root\runs\f32"
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$node = "$nodeRoot\node.exe"
$ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:TSX_DISABLE_CACHE = '1'
$env:NODE_DISABLE_COMPILE_CACHE = '1'
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE','ANORHA_AGENT_SESSION',
    'OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY',
    'GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN')) {
  [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$env:ANORHA_FC_FIXTURES = "$root\f29-empty-fixtures.json"
$env:ANORHA_FC_PORT = '17932'
$env:ANORHA_FC_TOKEN = [guid]::NewGuid().ToString('N')
$env:ANORHA_FC_ROOT = "$root\fc"
$tray = "$root\tray"
$runs = 5
if ($Mode -eq 'baseline') {
  if (!$env:F32_BASELINE_CURRENT) {
    $env:ANORHA_FC_ROOT = "$root\f28-fc"
    $tray = "$root\f28-tray"
  }
  $runs = 2
  if ((git -C $env:ANORHA_FC_ROOT rev-parse HEAD) -ne 'b959cca1fd705054fc8fad8ec47833eb559d2fa4' -or
      (git -C $tray rev-parse HEAD) -ne 'a506764f66d268c7bf5d04b251020243d86ee488') { throw 'Unexpected baseline revisions' }
}
if (Get-NetTCPConnection -LocalPort $env:ANORHA_FC_PORT -State Listen -ErrorAction SilentlyContinue) { throw 'Port is already bound' }

function Start-Observed([string]$Exe, [string]$Arguments, [string]$Directory) {
  $start = New-Object Diagnostics.ProcessStartInfo
  $start.FileName = $Exe
  $start.Arguments = $Arguments
  $start.WorkingDirectory = $Directory
  $start.UseShellExecute = $false
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $start.CreateNoWindow = $true
  [Diagnostics.Process]::Start($start)
}

function Counts([string]$Path, [int]$Worker, [datetime]$Until) {
  $filter = "*[System[(EventID=12 or EventID=14 or EventID=15) and Execution[@ProcessID=$Worker]]]"
  $paths = @{}
  $files = @{}
  $reads = 0
  [long]$bytes = 0
  foreach ($event in (Get-WinEvent -Path $Path -Oldest -FilterXPath $filter)) {
    if ($event.TimeCreated.ToUniversalTime() -gt $Until) { break }
    $data = $event.Properties
    if ($event.Id -eq 12) { $paths[[string]$data[1].Value] = [string]$data[6].Value; continue }
    if ($event.Id -eq 14) { $paths.Remove([string]$data[1].Value); continue }
    $file = $paths[[string]$data[2].Value]
    if ($file -notmatch '^\\Device\\HarddiskVolume[0-9]+\\anorha-fc\\') { continue }
    $files[$file] = $true
    $reads++
    $bytes += [long]$data[5].Value
  }
  @{files=$files.Count; requests=$reads; bytesRequested=$bytes}
}

$trace = Join-Path "$env:WINDIR\Temp" ("f32-learner-" + [guid]::NewGuid().ToString('N') + '.etl')
$name = "F32LearnerFileIo-$PID"
$all = @()
logman.exe start $name -p 'Microsoft-Windows-Kernel-File' 0x1B0 5 -bs 64 -nb 64 256 -o $trace -ets | Out-Null
if ($LASTEXITCODE) { throw 'ETW start failed' }
try {
  foreach ($condition in 'quiet','load') {
    $load = $null
    $loadFile = "$area\$Mode-kernel-load.bin"
    if (Test-Path -LiteralPath $loadFile) { throw 'The load file already exists' }
    try {
      if ($condition -eq 'load') {
        $load = Start-Observed $ps "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $area\disk-load.ps1 $loadFile" $area
        $line = $load.StandardOutput.ReadLineAsync()
        if (!$line.Wait(30000) -or $line.Result -ne 'disk-load-ready') { throw 'Disk writers failed to start' }
      }
      foreach ($i in 1..$runs) {
        if ($load -and $load.HasExited) { throw 'Disk writers stopped' }
        $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk -Filter "Name='F:'"
        $row = [ordered]@{mode=$Mode; condition=$condition; run=$i; queue=$disk.CurrentDiskQueueLength;
          writeBytesPerSecond=$disk.DiskWriteBytesPersec}
        $clock = [Diagnostics.Stopwatch]::StartNew()
        $argument = if ($Mode -eq 'baseline') { "integrations/tray/start-learner.mjs $tray" } else { 'integrations/tray/start-learner.mjs' }
        $service = Start-Observed $node $argument $env:ANORHA_FC_ROOT
        $err = $service.StandardError.ReadToEndAsync()
        try {
          $line = $service.StandardOutput.ReadLineAsync()
          if (!$line.Wait(34000) -or !$line.Result) {
            $finished = $service.WaitForExit(3000)
            if ($finished -and $err.Wait(2000)) {
              $reason = $err.Result -split '\r?\n' | Select-Object -First 1
              throw "No first startup receipt. Launcher exit $($service.ExitCode). $reason"
            }
            throw 'No first startup receipt'
          }
          $first = $line.Result | ConvertFrom-Json
          if ($Mode -eq 'bundle') {
            if ($first.type -ne 'fc-learner-listening') { throw 'Expected listening first' }
            $row.listening = $first
            $line = $service.StandardOutput.ReadLineAsync()
            if (!$line.Wait(17000) -or !$line.Result) { throw 'No warm receipt' }
            $ready = $line.Result | ConvertFrom-Json
          } else { $ready = $first }
          $row.observedWarmMs = $clock.ElapsedMilliseconds
          $row.readyAt = [datetime]::UtcNow
          if ($ready.type -ne 'fc-learner-ready' -or $ready.port -ne [int]$env:ANORHA_FC_PORT) { throw 'Unexpected warm receipt' }
          $row.ready = $ready
          $worker = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($service.Id) and Name='node.exe'")
          if ($worker.Count -ne 1) { throw 'Expected one learner worker' }
          $row.worker = $worker[0].ProcessId
          try {
            Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$($ready.port)/compile" -Method Post -Headers @{Authorization="Bearer $env:ANORHA_FC_TOKEN"} -ContentType 'application/json' -Body '{' | Out-Null
            throw 'Malformed compile unexpectedly succeeded'
          } catch {
            if (!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 400) { throw }
            $row.probeStatus = 400
          }
        } catch {
          if ($err.IsCompleted) { Write-Error ($err.Result -split '\r?\n' | ForEach-Object { $_.Substring(0, [Math]::Min(500,$_.Length)) } | Select-Object -First 10 | Out-String) -ErrorAction Continue }
          throw
        } finally {
          if (!$service.HasExited) { $service.Kill(); $service.WaitForExit() }
        }
        $cleanup = [Diagnostics.Stopwatch]::StartNew()
        while ((Get-Process -Id $row.worker -ErrorAction SilentlyContinue) -and $cleanup.ElapsedMilliseconds -lt 5000) {
          Start-Sleep -Milliseconds 50
        }
        $row.workerStopped = !(Get-Process -Id $row.worker -ErrorAction SilentlyContinue)
        if (!$row.workerStopped) { throw 'Learner worker survived launcher shutdown' }
        $all += $row
      }
    } finally {
      if ($load) {
        if (!$load.HasExited) { $load.Kill(); $load.WaitForExit() }
        Remove-Item -LiteralPath $loadFile -ErrorAction Stop
      }
    }
  }
} finally {
  logman.exe stop $name -ets | Out-Null
  try {
    foreach ($row in $all) {
      $row.fileIo = Counts $trace $row.worker $row.readyAt
      $row.readyAt = $row.readyAt.ToString('o')
      $row | ConvertTo-Json -Compress -Depth 8
    }
  } finally {
    Remove-Item -LiteralPath $trace -Force
  }
}
