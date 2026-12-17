# MES: інструкції для агента

Стек: FastAPI + SQLAlchemy 2 (async) + asyncpg + Alembic + PostgreSQL 18;
React 19 + TypeScript + Vite + Tailwind 4 + shadcn/ui (radix-nova); усе в Docker Compose.
Повний перелік підключеного: docs/stack.md.

## Перед роботою прочитай
1. docs/stack.md: що підключено, а що ні
2. docs/architecture.md: рішення щодо продукту
3. docs/roadmap.md: поточний етап і чекбокси

## Команди
- Запуск: `docker compose up --build`
- Тести API (db має бути запущений):
  `docker compose run --rm --no-deps -v "${PWD}/api:/app" --entrypoint pytest api tests -q`
- Ruff: `docker compose run --rm --no-deps -v "${PWD}/api:/app" --entrypoint ruff api check app tests`
- Тести фронтенду: у `web/` виконати `npm test`
- ESLint: у `web/` виконати `npm run lint`
- OpenAPI типи: оновити `web/openapi.json` з API, у `web/` виконати `npm run openapi`
- shadcn-примітиви: CLI запускати з каталогу `web/`

## Правила
- Схему БД змінюй тільки через нову міграцію Alembic. Старі міграції не редагуй.
- Нові залежності не встановлюй без погодження: спершу запропонуй з обґрунтуванням.
- Нову сторінку реєструй у `api/app/pages.py` (роль, шлях, маршрути API).
- Інтерфейс українською мовою.
- Секрети не комітити; налаштування через змінні оточення.
- Після змін оновлюй таблиці в docs/stack.md та чекбокси в docs/roadmap.md.
- Перед зміною схеми БД або авторизації покажи план і дочекайся підтвердження.

## Де що лежить
- `api/app/pages.py`: реєстр сторінок і ролей
- `api/app/schemas.py`: схеми Pydantic
- `api/tests/`: тести на окремій базі `mes_test`
- `web/src/components/ui/`: примітиви shadcn

## Skills
- `.agents/skills/add-api-endpoint/SKILL.md`
- `.agents/skills/add-migration/SKILL.md`
- `.agents/skills/add-shadcn-component/SKILL.md`
- `.agents/skills/add-page/SKILL.md`
