param([Parameter(Mandatory=$true)][ValidateSet('isolated','original')][string]$profile)
$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$env:TEMP = "$root\tmp"
$env:TMP = $env:TEMP
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
foreach ($name in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE','ANORHA_AGENT_SESSION',
    'OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY',
    'GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN','ANORHA_FC_TOKEN')) {
    [Environment]::SetEnvironmentVariable($name, $null, 'Process')
}
if ($profile -eq 'isolated') {
    $env:USERPROFILE = "$root\runs\f29-learn-1\cli-profile"
    $env:APPDATA = "$env:USERPROFILE\AppData\Roaming"
    $env:LOCALAPPDATA = "$env:USERPROFILE\AppData\Local"
}
$env:PLAYWRIGHT_BROWSERS_PATH = "$root\browsers"
$clock = [Diagnostics.Stopwatch]::StartNew()
$p = Start-Process "$nodeRoot\node.exe" -WorkingDirectory "$root\tray" -WindowStyle Hidden `
    -ArgumentList @('--import','tsx',"$root\f29-import-probe.mjs") `
    -RedirectStandardOutput "$root\f29-$profile-probe.log" -RedirectStandardError "$root\f29-$profile-probe.err" -PassThru
if (!$p.WaitForExit(45000)) {
    $p.Kill()
    $p.WaitForExit()
    "Probe timed out after $($clock.ElapsedMilliseconds) ms"
}
Get-Content "$root\f29-$profile-probe.log","$root\f29-$profile-probe.err"
