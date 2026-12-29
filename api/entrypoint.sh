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

# Сторінки тримають з'єднання /api/events відкритим, тож без межі зупинка чекала б на них.
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 3
