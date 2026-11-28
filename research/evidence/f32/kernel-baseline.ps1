$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
$area = "$root\runs\f32"
$env:Path = "C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
$paths = @(
  @{ current="$root\fc"; baseline="$area\baseline-fc"; sha='b959cca1fd705054fc8fad8ec47833eb559d2fa4' },
  @{ current="$root\tray"; baseline="$area\baseline-tray"; sha='a506764f66d268c7bf5d04b251020243d86ee488' }
)
$created = @()
try {
  foreach ($p in $paths) {
    if (Test-Path -LiteralPath $p.baseline) { throw "Baseline worktree already exists: $($p.baseline)" }
    git -C $p.current worktree add --detach $p.baseline $p.sha | Out-Null
    if ($LASTEXITCODE) { throw 'Could not create the baseline worktree' }
    $created += $p
    New-Item -ItemType Junction -Path "$($p.baseline)\node_modules" -Target "$($p.current)\node_modules" | Out-Null
  }
  & "$area\kernel-measure.ps1" baseline
} finally {
  foreach ($p in $created) {
    if (Test-Path -LiteralPath "$($p.baseline)\node_modules") {
      cmd.exe /d /c rmdir "$($p.baseline)\node_modules"
      if ($LASTEXITCODE) { throw 'Could not remove the dependency junction' }
    }
    git -C $p.current worktree remove $p.baseline
    if ($LASTEXITCODE) { throw 'Could not remove the baseline worktree' }
  }
}
