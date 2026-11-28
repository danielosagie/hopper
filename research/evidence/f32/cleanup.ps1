$ErrorActionPreference = 'Stop'
$trayToken = [IO.File]::ReadAllText('C:\Users\Katie\.ponder\bridge-token').Trim()
$config = 'header = "Authorization: Bearer ' + $trayToken + '"'
$reply = $config | & 'C:\Windows\System32\curl.exe' --config - --fail --silent --show-error --max-time 10 'http://127.0.0.1:7900/agent/session/status'
if ($LASTEXITCODE) { throw "Tray session status curl exited with $LASTEXITCODE" }
$traySession = ($reply | ConvertFrom-Json).active
$ports = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in 17932,17933,17934 })
$learners = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
    $_.CommandLine -match '(fc-learner\.mjs|start-learner\.mjs|serve-fc-learner\.mts)'
})
$browsers = @(Get-CimInstance Win32_Process -Filter "Name='chrome-headless-shell.exe'" | Where-Object {
    $_.CommandLine -like '*anorha-fc*'
})
$loadFiles = @(Get-ChildItem 'F:\anorha-fc\runs\f32' -Filter '*load.bin')
[ordered]@{diskLoadFiles=$loadFiles.Count; compilerListeners=$ports.Count; learnerProcesses=$learners.Count; isolatedChromiumProcesses=$browsers.Count;
    activeTraySession=($null -ne $traySession)} | ConvertTo-Json -Compress
if ($loadFiles.Count -or $ports.Count -or $learners.Count -or $browsers.Count -or $null -ne $traySession) { exit 1 }
