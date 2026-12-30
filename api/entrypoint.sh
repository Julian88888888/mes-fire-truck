#!/bin/sh
set -eu

if [ "${DEMO:-}" = "1" ]; then
  # Ключ живе до перезапуску. Спільний із робочою системою впустив би демо-користувача в неї.
  JWT_SECRET=$(python -c "import secrets; print(secrets.token_hex(32))")
  export JWT_SECRET
fi

i=0
until alembic upgrade head; do
  i=$((i + 1))
  if [ "$i" -gt 20 ]; then
    exit 1
  fi
  sleep 2
done

if [ "${DEMO:-}" = "1" ]; then
  python -m app.demo_seed
fi

# Сторінки тримають з'єднання /api/events відкритим, тож без межі зупинка чекала б на них.
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --timeout-graceful-shutdown 3
