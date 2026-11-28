$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$area = "$root\runs\f32"
$nodeRoot = [IO.File]::ReadAllText("$root\node-path.txt").Trim()
$env:Path = "$nodeRoot;C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
Remove-Item Env:NODE_OPTIONS,Env:NODE_PATH,Env:NODE_COMPILE_CACHE -ErrorAction SilentlyContinue
foreach ($checkout in 'fc','tray') {
    Set-Location "$root\$checkout"
    $bundle = if ($checkout -eq 'fc') { 'fc-final.bundle' } else { 'tray-source.bundle' }
    git fetch "$area\$bundle" HEAD
    if ($LASTEXITCODE) { throw "Git fetch failed for $checkout" }
    if (git status --porcelain) { throw "Windows $checkout source checkout has changes" }
    git checkout --detach FETCH_HEAD
    if ($LASTEXITCODE) { throw "Git checkout failed for $checkout" }
    if (git status --porcelain) { throw "Windows $checkout source checkout has changes" }
    git rev-parse HEAD
}
& "$nodeRoot\node.exe" scripts/build-fc-learner.mjs "$root\fc"
if ($LASTEXITCODE) { throw 'Bundle build failed' }
