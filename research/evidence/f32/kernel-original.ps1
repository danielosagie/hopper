$ErrorActionPreference = 'Stop'
$root = 'F:\anorha-fc'
Set-Location "$root\runs\f32"
$env:Path = "C:\Program Files\Git\cmd;C:\Windows\System32;C:\Windows"
$paths = @(
  @{ path="$root\fc"; final='6769b79d1a1772294ed515a60b41aa9f37790b6d'; baseline='b959cca1fd705054fc8fad8ec47833eb559d2fa4' },
  @{ path="$root\tray"; final='13b65343e0d457c657bcfabc5073ec5d59724c36'; baseline='a506764f66d268c7bf5d04b251020243d86ee488' }
)
foreach ($p in $paths) {
  if ((git -C $p.path rev-parse HEAD) -ne $p.final -or (git -C $p.path status --porcelain)) {
    throw "Changes in $($p.path)"
  }
}
$switched = @()
try {
  foreach ($p in $paths) {
    git -C $p.path checkout --detach $p.baseline | Out-Null
    if ($LASTEXITCODE) { throw 'Could not check out the baseline' }
    $switched += $p
  }
  $env:F32_BASELINE_CURRENT = '1'
  & "$root\runs\f32\kernel-source.ps1" baseline
} finally {
  Remove-Item Env:F32_BASELINE_CURRENT -ErrorAction SilentlyContinue
  foreach ($p in $switched) {
    git -C $p.path checkout --detach $p.final | Out-Null
    if ($LASTEXITCODE) { throw 'Could not restore the final source revision' }
  }
}
