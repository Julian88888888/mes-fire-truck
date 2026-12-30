#!/bin/sh
# Копія робочої бази на самому сервері. Друкує шлях до файлу.
set -eu

cd "$(dirname "$0")/.."
name="${DB_NAME:-mes}"
mkdir -p backups
file="backups/${name}-server-before-$(date +%Y-%m-%d-%H%M%S).dump"
if ! docker compose exec -T db pg_dump -U mes -d "$name" -Fc > "$file"; then
  rm -f "$file"
  echo "Копію бази не зроблено, далі не йдемо." >&2
  exit 1
fi
echo "$file"
