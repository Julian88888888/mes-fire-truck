#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
mkdir -p backups
stamp=$(date +%Y-%m-%d)
file="backups/mes-${stamp}.dump"

if [ "${1:-}" = "--server" ]; then
  ssh mc1@192.168.25.44 "docker exec db pg_dump -U mes -d mes -Fc -f /tmp/mes.dump"
  scp mc1@192.168.25.44:/tmp/mes.dump "$file"
  ssh mc1@192.168.25.44 "rm -f /tmp/mes.dump"
else
  docker compose exec -T db pg_dump -U mes -d mes -Fc -f /tmp/mes.dump
  docker compose cp db:/tmp/mes.dump "$file"
  docker compose exec -T db rm -f /tmp/mes.dump
fi

find backups -name 'mes-*.dump' -mtime +14 -delete
echo "$file"
