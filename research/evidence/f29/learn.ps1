param([Parameter(Mandatory=$true)][ValidateRange(1,3)][int]$number)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = 'F:\anorha-fc'
$run = "$root\runs\f29-learn-$number"
New-Item -ItemType Directory -Path $run | Out-Null
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:USERPROFILE = "$run\cli-profile"
$env:PONDER_HOME = "$env:USERPROFILE\.ponder"
$env:APPDATA = "$env:USERPROFILE\AppData\Roaming"
$env:LOCALAPPDATA = "$env:USERPROFILE\AppData\Local"
New-Item -ItemType Directory -Path $env:USERPROFILE,$env:PONDER_HOME,$env:APPDATA,$env:LOCALAPPDATA -Force | Out-Null
$env:Path = "C:\Users\Katie\.ponder\bin;$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows;C:\Windows\System32\Wbem;C:\Windows\System32\WindowsPowerShell\v1.0"
if (Get-Command ps.exe -ErrorAction SilentlyContinue) { throw 'Unexpected ps.exe on PATH' }
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE','ANORHA_AGENT_SESSION',
    'OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY',
    'GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN')) {
    [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
$env:PONDER_BRIDGE_BASE_URL = 'http://127.0.0.1:7900'
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$env:ANORHA_FC_ROOT = "$root\fc"
$env:ANORHA_FC_FIXTURES = "$root\runs\f29-capture-$number\fixtures.json"
$env:ANORHA_FC_PORT = '17923'
$env:ANORHA_FC_TOKEN = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$service = $null
$stderr = $null
$record = [ordered]@{run=$number; port=[int]$env:ANORHA_FC_PORT; serviceStartedAt=$null; serviceReadyAt=$null; serviceStopped=$null; cliStartedAt=$null; cliFinishedAt=$null; exitCode=1}

function ListenerOpen {
    [bool](Get-NetTCPConnection -LocalPort $record.port -State Listen -ErrorAction SilentlyContinue)
}

function LearnerProcesses {
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
        $_.CommandLine -like "*$root\tray*" -and $_.CommandLine -match '(serve-fc-learner|start-learner)'
    }
}

function RemoveSecrets([string]$message) {
    foreach ($secret in @($env:ANORHA_FC_TOKEN,$env:PONDER_BRIDGE_TOKEN)) {
        if ($secret) { $message = $message.Replace($secret, '[redacted]') }
    }
    $message
}

try {
    if (ListenerOpen) { throw "Compiler port $($record.port) is already bound" }
    if (@(LearnerProcesses).Count) { throw 'A learner from this source checkout is already running' }
    $start = New-Object Diagnostics.ProcessStartInfo
    $start.FileName = "$nodeRoot\node.exe"
    $start.WorkingDirectory = "$root\fc"
    $start.Arguments = "integrations/tray/start-learner.mjs $root\tray"
    $start.UseShellExecute = $false
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.CreateNoWindow = $true
    $record.serviceStartedAt = [DateTime]::UtcNow.ToString('o')
    $startup = [Diagnostics.Stopwatch]::StartNew()
    $service = [Diagnostics.Process]::Start($start)
    $record['servicePid'] = $service.Id
    $stderr = $service.StandardError.ReadToEndAsync()
    $line = $service.StandardOutput.ReadLineAsync()
    if (!$line.Wait(35000)) { throw 'No startup receipt within 35 seconds' }
    $record['observedReadyMs'] = $startup.ElapsedMilliseconds
    if (!$line.Result) { throw 'The learner returned no startup receipt. See service.err.' }
    $ready = $line.Result | ConvertFrom-Json
    if ($ready.type -ne 'fc-learner-ready' -or $ready.port -ne $record.port) { throw 'Unexpected learner startup receipt' }
    $record.serviceReadyAt = [DateTime]::UtcNow.ToString('o')
    $record['ready'] = $ready
    [IO.File]::WriteAllText("$run\service.log", $line.Result + [Environment]::NewLine)

    $env:PONDER_BRIDGE_TOKEN = [IO.File]::ReadAllText('C:\Users\Katie\.ponder\bridge-token').Trim()
    $record.cliStartedAt = [DateTime]::UtcNow.ToString('o')
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $arguments = '/d /c anorha platform learn facebook_marketplace --capability create_listing --certify-only --create-url https://www.facebook.com/marketplace/create/item --params F:/anorha-fc/shirt.json --verify-params F:/anorha-fc/boots.json --json'
    $cli = Start-Process -WindowStyle Hidden -FilePath 'C:\Windows\System32\cmd.exe' -ArgumentList $arguments -WorkingDirectory $run -RedirectStandardOutput "$run\cli.json" -RedirectStandardError "$run\cli.err" -PassThru -Wait
    $record.cliFinishedAt = [DateTime]::UtcNow.ToString('o')
    $record['cliMs'] = $clock.ElapsedMilliseconds
    $record.exitCode = $cli.ExitCode

    $cliBody = Get-Content -LiteralPath "$run\cli.json" -Raw | ConvertFrom-Json
    if (!$cliBody.result.receiptFile) { throw 'The installed CLI returned no receipt path. See cli.json.' }
    $receipt = Get-Item -LiteralPath $cliBody.result.receiptFile
    $record['receiptSavedAt'] = $receipt.LastWriteTimeUtc.ToString('o')
    Copy-Item -LiteralPath $receipt.FullName -Destination "$run\learn-receipt.json"
} catch {
    $record.exitCode = 1
    $record['failure'] = RemoveSecrets $_.Exception.Message
} finally {
    try {
        if ($service) {
            if (!$service.HasExited) { $service.Kill(); $service.WaitForExit() }
            if ($stderr -and $stderr.Wait(5000)) {
                [IO.File]::WriteAllText("$run\service.err", (RemoveSecrets $stderr.Result))
            }
        }
        $cleanup = [Diagnostics.Stopwatch]::StartNew()
        do {
            $record['listenerAfterCleanup'] = ListenerOpen
            $record['learnerProcessesAfterCleanup'] = @(LearnerProcesses).Count
            if (!$record.listenerAfterCleanup -and !$record.learnerProcessesAfterCleanup) { break }
            Start-Sleep -Milliseconds 100
        } while ($cleanup.ElapsedMilliseconds -lt 5000)
        if ($service) {
            $record.serviceStopped = $service.HasExited -and !$record.listenerAfterCleanup -and !$record.learnerProcessesAfterCleanup
            if (!$record.serviceStopped) { throw 'The compiler did not stop' }
            $record['serviceStoppedAt'] = [DateTime]::UtcNow.ToString('o')
        }
    } catch {
        $record.exitCode = 1
        $record['cleanupFailure'] = RemoveSecrets $_.Exception.Message
    } finally {
        Remove-Item Env:ANORHA_FC_TOKEN,Env:PONDER_BRIDGE_TOKEN -ErrorAction SilentlyContinue
        [IO.File]::WriteAllText("$run\timing.json", ($record | ConvertTo-Json -Depth 8))
    }
}
exit $record.exitCode
