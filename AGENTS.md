# MES: інструкції для агента

Стек: FastAPI + SQLAlchemy 2 (async) + asyncpg + Alembic + PostgreSQL 18;
React 19 + TypeScript + Vite + Tailwind 4 + shadcn/ui (radix-nova); усе в Docker Compose.
Повний перелік підключеного: docs/stack.md.

## Перед роботою прочитай
1. docs/stack.md: що підключено, а що ні
2. docs/architecture.md: рішення щодо продукту
3. docs/database.md: таблиці, колонки і зв’язки PostgreSQL
4. docs/roadmap.md: поточний етап і чекбокси
5. docs/git.md: які git-дії можна просити в чаті
6. docs/work-time.md: як рахуються час, черга, простій і дати готовності

## Команди
- Запуск: `docker compose up --build`
- Тести API (db має бути запущений):
  `docker compose run --rm --no-deps -v "${PWD}/api:/app" -v "${PWD}/scripts:/scripts:ro" --entrypoint pytest api tests -q`
- Ruff: `docker compose run --rm --no-deps -v "${PWD}/api:/app" --entrypoint ruff api check app tests`
- Тести фронтенду: у `web/` виконати `npm test`
- ESLint: у `web/` виконати `npm run lint`
- OpenAPI типи: оновити `web/openapi.json` з API, у `web/` виконати `npm run openapi`
- shadcn-примітиви: CLI запускати з каталогу `web/`; MCP — `.cursor/mcp.json` (`npx shadcn@latest mcp --cwd web`), увімкнути в Cursor Settings → MCP

## Правила
- Схему БД змінюй тільки через нову міграцію Alembic. Старі міграції не редагуй.
- Нові залежності не встановлюй без погодження: спершу запропонуй з обґрунтуванням.
- Нову сторінку реєструй у `api/app/pages.py` (роль, шлях, маршрути API).
- Нові блоки й модулі інтерфейсу роби **під каркас `AppShell`** (`web/src/components/app-shell.tsx`): лише вміст сторінки в `web/src/pages/`, без власного меню, хедера чи «Вийти». Не дублюй layout і не обходь ліве меню.
- Дії в рядку таблиці (історія, редагувати, вимкнути, видалити) — лише кнопки-іконки `RowAction` (`web/src/components/row-action.tsx`), без тексту на кнопці.
- Інтерфейс українською мовою.
- Секрети не комітити; налаштування через змінні оточення.
- Після змін оновлюй таблиці в docs/stack.md та чекбокси в docs/roadmap.md.
- Перед зміною схеми БД або авторизації покажи план і дочекайся підтвердження.
- Git/GitHub: `docs/git.md` (фразі для вас) і `.cursor/rules/git-workflow.mdc` (правила для агента).

## Де що лежить
Повна карта папок — [docs/architecture.md](docs/architecture.md) → «Папки».
- `docs/database.md`: таблиці PostgreSQL і зв’язки
- `api/app/models.py`: моделі SQLAlchemy
- `api/app/pages.py`: реєстр сторінок і ролей
- `api/app/schemas.py`: схеми Pydantic
- `api/tests/`: тести на окремій базі `mes_test` (для другої робочої папки — своя, змінна `MES_TEST_DB`)
- `web/src/components/app-shell.tsx`: каркас після входу (меню, хедер, вихід)
- `web/src/components/ui/`: примітиви shadcn
- `web/src/api/`: HTTP-клієнт, TanStack Query, типи OpenAPI
- `web/src/pages/`: вміст сторінок під каркасом
- `.cursor/rules/web-stack.mdc`: Query, api client, DataTable, RHF/Zod, sonner

## Skills
- `.agents/skills/add-api-endpoint/SKILL.md`
- `.agents/skills/add-migration/SKILL.md`
- `.agents/skills/add-shadcn-component/SKILL.md`
- `.agents/skills/add-page/SKILL.md`
