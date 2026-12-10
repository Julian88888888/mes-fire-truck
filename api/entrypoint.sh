#!/bin/sh
set -eu

i=0
until alembic upgrade head; do
  i=$((i + 1))
  if [ "$i" -gt 20 ]; then
    exit 1
  fi
  sleep 2
done

exec uvicorn app.main:app --host 0.0.0.0 --port 8000
