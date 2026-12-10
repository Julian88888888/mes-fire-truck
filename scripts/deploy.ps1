$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $root
New-Item -ItemType Directory -Force -Path backups | Out-Null
$file = Join-Path backups "mes-to-server.dump"

docker compose exec -T db pg_dump -U mes -d mes -Fc -f /tmp/mes-to-server.dump
docker compose cp "db:/tmp/mes-to-server.dump" $file
docker compose exec -T db rm -f /tmp/mes-to-server.dump

ssh mc1@192.168.25.44 "cd /home/mc1/mes-fire-truck && git pull --ff-only origin main && docker compose up -d --build"
scp $file mc1@192.168.25.44:/tmp/mes.dump
ssh mc1@192.168.25.44 'cd /home/mc1/mes-fire-truck && docker compose stop api && docker cp /tmp/mes.dump db:/tmp/mes.dump && docker exec db pg_restore -U mes -d mes --clean --if-exists --no-owner /tmp/mes.dump; status=$?; docker exec db rm -f /tmp/mes.dump; rm -f /tmp/mes.dump; docker compose start api; exit $status'

Write-Output $file
