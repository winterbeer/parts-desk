# Daily backup of the live Parts Desk database, saved in OneDrive so a copy exists off this PC.
# Makes: the real backup (.sql), a check that it replays cleanly, and a readable folder (web pages + photos).
# Only reads from the live system. Never deletes a .sql backup; only old readable folders (they can be rebuilt from the .sql) are tidied, keeping the newest 3.
$ErrorActionPreference = "Stop"
$project = Split-Path -Parent $PSScriptRoot
$dest = "C:\Backups\Parts Desk Backups"
New-Item -ItemType Directory -Force $dest | Out-Null
$log = Join-Path $dest "backup-log.txt"
function Log($m) { Add-Content -Path $log -Value ((Get-Date -Format "yyyy-MM-dd HH:mm") + "  " + $m) }
Set-Location $project
try {
  $name = "parts-desk-" + (Get-Date -Format "yyyyMMdd-HHmm")
  $sql = Join-Path $dest ($name + ".sql")
  & npx.cmd wrangler d1 export parts-desk --remote --output $sql | Out-Null
  if (-not (Test-Path $sql) -or (Get-Item $sql).Length -lt 1000) { throw "export did not produce a file" }
  $check = & node --no-warnings tools/check-backup.mjs $sql | Out-String
  $skipped = ([regex]::Match($check, "rules skip when replaying: (\d+)")).Groups[1].Value
  if ($skipped -ne "0") { throw "backup check reports $skipped skipped events" }
  & node --no-warnings tools/readable-backup.mjs $sql | Out-Null
  $mb = [math]::Round((Get-Item $sql).Length / 1MB, 1)
  Log ("OK  " + $name + ".sql  " + $mb + " MB  (0 events skipped)")
  Get-ChildItem $dest -Directory -Filter "*-readable" | Sort-Object LastWriteTime -Descending | Select-Object -Skip 3 | Remove-Item -Recurse -Force
} catch { Log ("FAILED  " + $_.Exception.Message); exit 1 }
