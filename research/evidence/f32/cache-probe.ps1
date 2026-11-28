$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$homeDir = "$root\runs\f32\compile-cache"
if (Test-Path -LiteralPath $homeDir) { throw 'Compile-cache folder already exists' }
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$node = "$nodeRoot\node.exe"
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
$env:ANORHA_FC_ROOT = "$root\fc"
$env:ANORHA_FC_FIXTURES = "$root\f29-empty-fixtures.json"
$env:ANORHA_FC_PORT = '17934'
$env:ANORHA_FC_TOKEN = [guid]::NewGuid().ToString('N')
foreach ($key in @('NODE_OPTIONS','NODE_PATH','NODE_COMPILE_CACHE','NODE_DISABLE_COMPILE_CACHE','ANORHA_AGENT_SESSION',
    'OPENROUTER_API_KEY','OPENAI_API_KEY','CODEX_API_KEY','CODEX_HOME','ANTHROPIC_API_KEY',
    'GEMINI_API_KEY','ANORHA_ADMIN_TOKEN','PONDER_BRIDGE_TOKEN')) {
  [Environment]::SetEnvironmentVariable($key, $null, 'Process')
}
Set-Location "$root\fc"
try {
  foreach ($i in 1..4) {
    foreach ($on in $false,$true) {
      if ($on) {
        Remove-Item Env:NODE_DISABLE_COMPILE_CACHE -ErrorAction SilentlyContinue
        $env:NODE_COMPILE_CACHE = $homeDir
      } else {
        Remove-Item Env:NODE_COMPILE_CACHE -ErrorAction SilentlyContinue
        $env:NODE_DISABLE_COMPILE_CACHE = '1'
      }
      $line = & $node integrations/tray/start-learner.mjs -- $node --version
      if ($LASTEXITCODE) { throw 'The cache probe failed' }
      $ready = $line[1] | ConvertFrom-Json
      if ($ready.type -ne 'fc-learner-ready') { throw 'Expected a warm receipt' }
      [ordered]@{run=$i; cacheEnabled=$on; warmMs=$ready.elapsedMs; nodeEntryMs=$ready.timings.nodeEntryMs;
        importsMs=$ready.timings.dependenciesMs} | ConvertTo-Json -Compress
    }
  }
} finally {
  if (Test-Path -LiteralPath $homeDir) { Remove-Item -LiteralPath $homeDir -Recurse -Force }
}
