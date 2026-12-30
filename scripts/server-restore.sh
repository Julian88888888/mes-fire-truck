#!/bin/sh
# Виконується на сервері: замінює робочу базу дампом із ноутбука.
#   sh scripts/server-restore.sh /tmp/mes-new.dump
# Дамп спершу розгортається в окрему базу. Якщо він пошкоджений, робоча лишається як була.
set -eu

cd "$(dirname "$0")/.."
dump="$1"
name="${DB_NAME:-mes}"
in_db() { docker compose exec -T db "$@"; }

backup=$(sh scripts/server-backup.sh)
echo "Копія попередньої бази: $backup"
in_db dropdb -U mes --if-exists "${name}_new"
in_db createdb -U mes "${name}_new"
if ! in_db pg_restore -U mes -d "${name}_new" --no-owner --exit-on-error < "$dump"; then
  in_db dropdb -U mes --if-exists "${name}_new"
  echo "Дамп не розгорнувся. Робочу базу не змінено." >&2
  exit 1
fi

docker compose stop api
# Обидва перейменування в одній транзакції: бази без назви не буде навіть при збої.
if in_db psql -U mes -d postgres -v ON_ERROR_STOP=1 --single-transaction \
  -c "ALTER DATABASE \"$name\" RENAME TO \"${name}_old\"" \
  -c "ALTER DATABASE \"${name}_new\" RENAME TO \"$name\""; then
  in_db dropdb -U mes "${name}_old"
  status=0
else
  echo "Базу не замінено, робоча лишилася попередньою." >&2
  status=1
fi
docker compose up -d --wait api
rm -f "$dump"
exit "$status"
