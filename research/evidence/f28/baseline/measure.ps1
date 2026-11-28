$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$dir = Join-Path $root 'runs\f28-startup-baseline'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
Remove-Item Env:NODE_OPTIONS,Env:NODE_PATH,Env:NODE_COMPILE_CACHE -ErrorAction SilentlyContinue
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$env:ANORHA_FC_ROOT = "$root\fc"
$env:ANORHA_FC_FIXTURES = "$root\fixtures-f27-fresh.json"
$env:ANORHA_FC_PORT = '17928'
$env:ANORHA_FC_TOKEN = [guid]::NewGuid().ToString('N')
if (Get-NetTCPConnection -LocalPort $env:ANORHA_FC_PORT -State Listen -ErrorAction SilentlyContinue) { throw 'Compiler port is already bound' }
Set-Location "$root\tray"
foreach ($i in 1..3) {
  $startup = [Diagnostics.Stopwatch]::StartNew()
  $service = Start-Process -FilePath "$nodeRoot\node.exe" -ArgumentList @('--import','tsx','scripts/f28-startup-baseline.mts') -RedirectStandardOutput "$dir\$i.jsonl" -RedirectStandardError "$dir\$i.err" -PassThru
  $spawn = $startup.ElapsedMilliseconds
  $seen = $null
  try {
    do {
      if ($null -eq $seen -and (Select-String -LiteralPath "$dir\$i.jsonl" -SimpleMatch 'fc learner listening on 127.0.0.1:' -Quiet)) {
        $seen = $startup.ElapsedMilliseconds
      }
      $service.Refresh()
      if ($service.HasExited) { break }
      Start-Sleep -Milliseconds 200
    } while ($startup.ElapsedMilliseconds -lt 45000)
  } finally {
    if (!$service.HasExited) { $service.Kill(); $service.WaitForExit() }
    [ordered]@{run=$i; startProcessMs=$spawn; logProbeMs=$seen; totalMs=$startup.ElapsedMilliseconds; exit=$service.ExitCode} | ConvertTo-Json -Compress
  }
}
