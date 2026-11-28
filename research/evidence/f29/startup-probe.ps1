$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$node = "$nodeRoot\node.exe"
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE','ANORHA_AGENT_SESSION',
    'OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY',
    'GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN')) {
  [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
$env:USERPROFILE = "$root\runs\f29-learn-1\cli-profile"
$env:APPDATA = "$env:USERPROFILE\AppData\Roaming"
$env:LOCALAPPDATA = "$env:USERPROFILE\AppData\Local"
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$env:ANORHA_FC_ROOT = "$root\fc"
$env:ANORHA_FC_FIXTURES = "$root\f29-empty-fixtures.json"
$env:ANORHA_FC_PORT = '17929'
$env:ANORHA_FC_TOKEN = [guid]::NewGuid().ToString('N')

function ListenerOpen {
  [bool](Get-NetTCPConnection -LocalPort $env:ANORHA_FC_PORT -State Listen -ErrorAction SilentlyContinue)
}

foreach ($run in 1..2) {
  if (ListenerOpen) { throw 'Compiler port is already bound' }
  $nodeClock = [Diagnostics.Stopwatch]::StartNew()
  $bareNode = & $node --eval 'process.stdout.write(String(Math.round(performance.now())))'
  if ($LASTEXITCODE) { throw 'Bare Node probe failed' }
  $nodeWall = $nodeClock.ElapsedMilliseconds
  $start = New-Object Diagnostics.ProcessStartInfo
  $start.FileName = $node
  $start.WorkingDirectory = "$root\fc"
  $start.Arguments = "integrations/tray/start-learner.mjs $root\tray"
  $start.UseShellExecute = $false
  $start.RedirectStandardOutput = $true
  $start.CreateNoWindow = $true
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $service = [Diagnostics.Process]::Start($start)
  try {
    $line = $service.StandardOutput.ReadLineAsync()
    if (!$line.Wait(35000)) { throw 'The startup observer did not receive a line within 35 seconds' }
    $observedMs = $clock.ElapsedMilliseconds
    if (!$line.Result) { throw "The learner returned no readiness receipt" }
    $ready = $line.Result | ConvertFrom-Json
    if ($ready.type -ne 'fc-learner-ready' -or $ready.port -ne [int]$env:ANORHA_FC_PORT) { throw 'Unexpected readiness receipt' }
    $probe = [Diagnostics.Stopwatch]::StartNew()
    $status = 200
    try {
      Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$($ready.port)/compile" -Method Post `
        -Headers @{Authorization="Bearer $env:ANORHA_FC_TOKEN"} -ContentType 'application/json' -Body '{' | Out-Null
    } catch {
      if (!$_.Exception.Response) { throw }
      $status = [int]$_.Exception.Response.StatusCode
    }
    $probeMs = $probe.ElapsedMilliseconds
    if ($status -ne 400) { throw "Unexpected compile readiness probe status $status" }
  } finally {
    if (!$service.HasExited) { $service.Kill(); $service.WaitForExit() }
  }
  $cleanup = [Diagnostics.Stopwatch]::StartNew()
  do {
    $listenerAfterCleanup = ListenerOpen
    $workersAfterCleanup = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
      $_.CommandLine -like '*anorha-fc*' -and $_.CommandLine -match '(serve-fc-learner|start-learner)'
    }).Count
    if (!$listenerAfterCleanup -and !$workersAfterCleanup) { break }
    Start-Sleep -Milliseconds 100
  } while ($cleanup.ElapsedMilliseconds -lt 5000)
  [ordered]@{run=$run; bareNodeMs=[int]$bareNode; bareNodeWallMs=$nodeWall; observedReadyMs=$observedMs;
    ready=$ready; probeStatus=$status; probeMs=$probeMs; listenerAfterCleanup=$listenerAfterCleanup;
    workersAfterCleanup=$workersAfterCleanup} | ConvertTo-Json -Compress -Depth 6
  if ($listenerAfterCleanup -or $workersAfterCleanup) { throw 'The learner did not stop after launcher shutdown' }
}
