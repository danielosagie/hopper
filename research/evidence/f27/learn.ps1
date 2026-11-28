param([Parameter(Mandatory=$true)][ValidatePattern('^f27-(c8|fresh)(-[a-z0-9]+)?$')][string]$name)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = 'F:\anorha-fc'
$run = "$root\runs\$name"
New-Item -ItemType Directory -Path $run | Out-Null
$fixture = if ($name.StartsWith('f27-fresh')) {'fresh'} else {'c8'}
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:USERPROFILE = "$run\cli-profile"
$env:PONDER_HOME = "$env:USERPROFILE\.ponder"
$env:APPDATA = "$env:USERPROFILE\AppData\Roaming"
$env:LOCALAPPDATA = "$env:USERPROFILE\AppData\Local"
New-Item -ItemType Directory -Path $env:USERPROFILE,$env:PONDER_HOME,$env:APPDATA,$env:LOCALAPPDATA -Force | Out-Null
$env:Path = "C:\Users\Katie\.ponder\bin;$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0"
Remove-Item Env:NODE_OPTIONS,Env:NODE_PATH -ErrorAction SilentlyContinue
if (Get-Command ps.exe -ErrorAction SilentlyContinue) { throw 'Unexpected ps.exe on PATH' }
$env:PONDER_BRIDGE_BASE_URL = 'http://127.0.0.1:7900'

$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$env:ANORHA_FC_ROOT = "$root\fc"
$env:ANORHA_FC_FIXTURES = if ($fixture -eq 'fresh') {"$root\fixtures-f27-fresh.json"} else {"$root\fixtures-c8.json"}
$env:ANORHA_FC_PORT = '17923'
foreach ($key in @('ANORHA_AGENT_SESSION','OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY','GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN')) {
    [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$env:ANORHA_FC_TOKEN = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
[Array]::Clear($bytes, 0, $bytes.Length)

$service = $null
$record = [ordered]@{fixture=$fixture; port=[int]$env:ANORHA_FC_PORT; psExeOnPath=$false; nodePreload=$false; serviceStartedAt=$null; serviceReadyAt=$null; serviceStopped=$null; cliStartedAt=$null; cliFinishedAt=$null; cliSeconds=$null; exitCode=1}
try {
    if (Get-NetTCPConnection -LocalPort $record.port -State Listen -ErrorAction SilentlyContinue) {
        throw "Compiler port $($record.port) is already bound"
    }
    $record.serviceStartedAt = [DateTime]::UtcNow.ToString('o')
    $service = Start-Process -WindowStyle Hidden -FilePath "$nodeRoot\node.exe" -ArgumentList @('--import','tsx','scripts/serve-fc-learner.mts') -WorkingDirectory "$root\tray" -RedirectStandardOutput "$run\service.log" -RedirectStandardError "$run\service.err" -PassThru
    $record['servicePid'] = $service.Id
    $startup = [Diagnostics.Stopwatch]::StartNew()
    do {
        $service.Refresh()
        if ($service.HasExited) { throw "Compiler exited during startup ($($service.ExitCode))" }
        if ((Test-Path "$run\service.log") -and (Select-String -LiteralPath "$run\service.log" -SimpleMatch 'fc learner listening on 127.0.0.1:' -Quiet)) { break }
        Start-Sleep -Milliseconds 200
    } while ($startup.Elapsed.TotalSeconds -lt 60)
    if (!(Select-String -LiteralPath "$run\service.log" -SimpleMatch 'fc learner listening on 127.0.0.1:' -Quiet)) { throw 'Compiler startup timed out' }
    $record.serviceReadyAt = [DateTime]::UtcNow.ToString('o')

    $env:PONDER_BRIDGE_TOKEN = [IO.File]::ReadAllText('C:\Users\Katie\.ponder\bridge-token').Trim()
    $record.cliStartedAt = [DateTime]::UtcNow.ToString('o')
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $arguments = '/d /c anorha platform learn facebook_marketplace --capability create_listing --certify-only --create-url https://www.facebook.com/marketplace/create/item --params F:/anorha-fc/shirt.json --verify-params F:/anorha-fc/boots.json --json'
    $cli = Start-Process -WindowStyle Hidden -FilePath 'C:\Windows\System32\cmd.exe' -ArgumentList $arguments -WorkingDirectory $run -RedirectStandardOutput "$run\cli.json" -RedirectStandardError "$run\cli.err" -PassThru -Wait
    $clock.Stop()
    $record.cliFinishedAt = [DateTime]::UtcNow.ToString('o')
    $record.cliSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 3)
    $record.exitCode = $cli.ExitCode
    $cliBody = Get-Content -LiteralPath "$run\cli.json" -Raw | ConvertFrom-Json
    if ($cliBody.result.receiptFile) {
        $receipt = Get-Item -LiteralPath $cliBody.result.receiptFile
        $record['receiptSavedAt'] = $receipt.LastWriteTimeUtc.ToString('o')
        $record['cliToReceiptSeconds'] = [Math]::Round(($receipt.LastWriteTimeUtc - [DateTime]::Parse($record.cliStartedAt).ToUniversalTime()).TotalSeconds, 3)
    }
} catch {
    $message = $_.Exception.Message
    foreach ($secret in @($env:ANORHA_FC_TOKEN,$env:PONDER_BRIDGE_TOKEN)) {
        if ($secret) { $message = $message.Replace($secret, '[redacted]') }
    }
    $record.exitCode = 1
    $record['failure'] = $message
} finally {
    if ($service) {
        $service.Refresh()
        if (!$service.HasExited) { $service.Kill(); $service.WaitForExit() }
        $service.Refresh()
        $record.serviceStopped = $service.HasExited
        $record['serviceStoppedAt'] = [DateTime]::UtcNow.ToString('o')
    }
    Remove-Item Env:ANORHA_FC_TOKEN,Env:PONDER_BRIDGE_TOKEN -ErrorAction SilentlyContinue
    $record['listenerAfterCleanup'] = [bool](Get-NetTCPConnection -LocalPort $record.port -State Listen -ErrorAction SilentlyContinue)
    [IO.File]::WriteAllText("$run\timing.json", ($record | ConvertTo-Json))
    [IO.File]::WriteAllText("$run\learn.status", [string]$record.exitCode)
}
exit $record.exitCode
