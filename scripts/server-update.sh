#!/bin/sh
# Виконується на сервері після git pull: копія бази, нові контейнери, міграції. Дані лишаються.
set -eu

cd "$(dirname "$0")/.."
docker compose up -d --wait db
# Окремим рядком: усередині echo невдала копія не зупинила б викладку.
backup=$(sh scripts/server-backup.sh)
echo "Копія бази: $backup"
docker compose up -d --build --wait
docker compose -f docker-compose.demo.yml up -d --build --wait
