$ErrorActionPreference = 'Stop'
$area = 'F:\anorha-fc\runs\f32'
$file = "$area\live-load.bin"
$stop = "$area\live-load.stop"
if ((Test-Path -LiteralPath $file) -or (Test-Path -LiteralPath $stop)) { throw 'The live load files already exist' }
$start = New-Object Diagnostics.ProcessStartInfo
$start.FileName = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
$start.Arguments = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $area\disk-load.ps1 $file"
$start.UseShellExecute = $false
$start.RedirectStandardOutput = $true
$start.CreateNoWindow = $true
$load = [Diagnostics.Process]::Start($start)
try {
  $line = $load.StandardOutput.ReadLineAsync()
  if (!$line.Wait(30000) -or $line.Result -ne 'disk-load-ready') { throw 'Disk writers failed to start' }
  [ordered]@{loadStarted=$true; at=[datetime]::UtcNow.ToString('o')} | ConvertTo-Json -Compress
  while (!(Test-Path -LiteralPath $stop)) {
    if ($load.HasExited) { throw 'Disk writers exited during the live run' }
    $disk = Get-CimInstance Win32_PerfFormattedData_PerfDisk_LogicalDisk -Filter "Name='F:'"
    [ordered]@{at=[datetime]::UtcNow.ToString('o'); queue=$disk.CurrentDiskQueueLength; writeBytesPerSecond=$disk.DiskWriteBytesPersec} | ConvertTo-Json -Compress
    Start-Sleep -Seconds 2
  }
} finally {
  if (!$load.HasExited) { $load.Kill(); $load.WaitForExit() }
  Remove-Item -LiteralPath $file -ErrorAction Stop
  [ordered]@{loadStopped=$true; fileDeleted=(!(Test-Path -LiteralPath $file)); at=[datetime]::UtcNow.ToString('o')} | ConvertTo-Json -Compress
}
