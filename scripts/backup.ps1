$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
New-Item -ItemType Directory -Force -Path backups | Out-Null
$stamp = Get-Date -Format "yyyy-MM-dd"
$file = Join-Path backups "mes-$stamp.dump"

if ($args -contains "--server") {
  ssh mc1@192.168.25.44 "docker exec db pg_dump -U mes -d mes -Fc -f /tmp/mes.dump"
  scp mc1@192.168.25.44:/tmp/mes.dump $file
  ssh mc1@192.168.25.44 "rm -f /tmp/mes.dump"
} else {
  docker compose exec -T db pg_dump -U mes -d mes -Fc -f /tmp/mes.dump
  docker compose cp "db:/tmp/mes.dump" $file
  docker compose exec -T db rm -f /tmp/mes.dump
}

Get-ChildItem backups -Filter "mes-*.dump" |
  Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } |
  Remove-Item -Force

Write-Output $file
