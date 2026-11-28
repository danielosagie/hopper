param([Parameter(Mandatory=$true)][ValidateSet('baseline','bundle')][string]$Mode, [string]$Bundle)
$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$area = "$root\runs\f32"
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$node = "$nodeRoot\node.exe"
$env:F32_WINDOWS_ROOT = $root
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
$env:TSX_DISABLE_CACHE = '1'
$env:NODE_DISABLE_COMPILE_CACHE = '1'
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE','ANORHA_AGENT_SESSION',
    'OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY',
    'GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN')) {
  [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$env:ANORHA_FC_ROOT = "$root\fc"
$env:ANORHA_FC_FIXTURES = "$root\f29-empty-fixtures.json"
$env:ANORHA_FC_PORT = '17932'
$env:ANORHA_FC_TOKEN = [guid]::NewGuid().ToString('N')
if (Get-NetTCPConnection -LocalPort $env:ANORHA_FC_PORT -State Listen -ErrorAction SilentlyContinue) { throw 'Port is already bound' }

$counterFile = "$area\$Mode-disk.csv"
$counters = Start-Process -FilePath 'C:\Windows\System32\typeperf.exe' -ArgumentList '"\LogicalDisk(F:)\Current Disk Queue Length" "\LogicalDisk(F:)\Disk Write Bytes/sec" -si 1 -f CSV' -RedirectStandardOutput $counterFile -WindowStyle Hidden -PassThru
try {
  foreach ($condition in 'quiet','load') {
    $load = $null
    $loadFile = "$area\$Mode-load.bin"
    if (Test-Path -LiteralPath $loadFile) { throw "Disk load file already exists: $loadFile" }
    try {
      if ($condition -eq 'load') {
        $start = New-Object Diagnostics.ProcessStartInfo
        $start.FileName = 'C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe'
        $start.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $area\disk-load.ps1 $loadFile"
        $start.UseShellExecute = $false
        $start.RedirectStandardOutput = $true
        $start.CreateNoWindow = $true
        $load = [Diagnostics.Process]::Start($start)
        $line = $load.StandardOutput.ReadLineAsync()
        if (!$line.Wait(30000) -or $line.Result -ne 'disk-load-ready') { throw 'Disk writers failed to start' }
      }
      foreach ($i in 1..5) {
        if ($load -and $load.HasExited) { throw 'Disk writers stopped during the measurements' }
        $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk -Filter "Name='F:'"
        [ordered]@{ mode=$Mode; condition=$condition; run=$i; queue=$disk.CurrentDiskQueueLength; writeBytesPerSecond=$disk.DiskWriteBytesPersec } | ConvertTo-Json -Compress
        & $node "$area\measure.mjs" $Mode $area $condition $i $Bundle
        if ($LASTEXITCODE) { throw 'Startup measurement failed' }
      }
    } finally {
      if ($load) {
        if (!$load.HasExited) { $load.Kill(); $load.WaitForExit() }
        Remove-Item -LiteralPath $loadFile -ErrorAction Stop
      }
    }
  }
} finally {
  if (!$counters.HasExited) { $counters.Kill(); $counters.WaitForExit() }
}
