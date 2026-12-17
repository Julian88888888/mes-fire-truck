# Стек MES

Що лежить у репозиторії і що реально підключено в коді. Версії — з `docker-compose.yml`, `Dockerfile`, `package.json` і `requirements.txt`.

## Запуск

| Що є | Версія / місце | Використовується |
|---|---|---|
| Docker Compose | `docker-compose.yml` | так — разом піднімає `db`, `api`, `web` |
| PostgreSQL | 18 (`postgres:18`) | так — робоча база; healthcheck + `depends_on: service_healthy` |
| Python | 3.14 (`api/Dockerfile`) | так — образ API |
| Node.js | 26 (`web/Dockerfile`) | так — збірка інтерфейсу |
| Nginx | 1.28 (`web/Dockerfile`) | так — віддає зібраний сайт і проксує `/api` на API |
| Uvicorn | `api/entrypoint.sh` | так — після Alembic слухає `:8000` |
| Healthcheck API | `/api/health` | так — web чекає `service_healthy` |

Скрипти `scripts/deploy.ps1`, `scripts/backup.sh`, `scripts/backup.ps1` є і використовуються для викладки та дампів. WebSocket у коді немає.

## Інтерфейс (`web/`)

| Що є | Версія | Використовується |
|---|---|---|
| React | 19 | так |
| TypeScript | 5.9 | так |
| Vite | 8 | так — `dev`, `build`, `preview` |
| React Router | 7 (`react-router-dom`) | так — `BrowserRouter`, `Link`, `useLocation` |
| TanStack Query | 5 | так — `QueryClientProvider`, сторінка «Виконавці» |
| TanStack Table | 8 | так — `DataTable` |
| React Hook Form + Zod + `@hookform/resolvers` | RHF 7, Zod 4 | так — форма призначень операцій |
| openapi-typescript | 7 | так — `web/src/api/schema.d.ts` з `web/openapi.json` |
| Tailwind CSS | 4 (`@tailwindcss/vite`) | так — стилі в `src/index.css` |
| shadcn/ui | CLI `shadcn` 4, стиль `radix-nova` | так — примітиви в `web/src/components/ui/` |
| Radix UI | пакет `radix-ui` | так — кнопка, діалог, селект, чекбокс, label, badge |
| lucide-react | 1.90 | так — іконки в примітивах shadcn |
| sonner | 2 | так — тости (`Toaster`) |
| class-variance-authority | 0.7 | так — варіанти `button` і `badge` |
| clsx + tailwind-merge | через `cn` у `@/lib/utils` | так — злиття класів |
| Geist Variable | `@fontsource-variable/geist` | так — шрифт у `index.css` |
| tw-animate-css | 1.4 | так — імпорт у `index.css` |
| Vitest + Testing Library + jsdom | Vitest 4 | так — `npm test` |
| ESLint 9 + typescript-eslint | flat config | так — `npm run lint` |
| Prettier + prettier-plugin-tailwindcss | 3.x | так — `npm run format` |

Примітиви shadcn: `button`, `input`, `label`, `card`, `table`, `dialog`, `select`, `checkbox`, `badge`, `textarea`, `sonner`, `tabs`, `dropdown-menu`, `skeleton`, `field`, `separator`, `form`, `data-table`.

Типи API: `npm run openapi` (потрібен актуальний `web/openapi.json` з FastAPI `/openapi.json`).

### Прибрано з залежностей

| Пакет | Примітка |
|---|---|
| `cn` | замінено на `clsx` + `tailwind-merge` у `web/src/lib/utils.ts` |
| `@radix-ui/react-slot` | не імпортувався; `Slot` береться з `radix-ui` |

## API (`api/`)

| Що є | Версія | Використовується |
|---|---|---|
| FastAPI | 0.166 | так — люди, вхід, операції, виконавці |
| SQLAlchemy (asyncio) | 2.1 | так — моделі й сесія |
| asyncpg | ≥0.30 | так — `DATABASE_URL` |
| Alembic | 1.20 | так — міграції при старті |
| psycopg | ≥3.2 | так — `ALEMBIC_DATABASE_URL` |
| Pydantic | з FastAPI | так — `app/schemas.py` |
| pydantic-settings | ≥2.6 | **так, використовується** — `app/settings.py` (`Settings`, `get_settings` на старті app) |
| PyJWT | ≥2.10 | так — токен HS256, TTL з `JWT_TTL_MINUTES` |
| slowapi | ≥0.1.9 | так — ліміт на `POST /api/auth/login` (`LOGIN_RATE_LIMIT`) |
| pytest + pytest-asyncio + httpx | pytest ≥8 | так — `api/tests/` на `mes_test` |
| Ruff | ≥0.14 | так — `api/pyproject.toml`, `ruff check app tests` |

## Дані й доступ

| Що є | Використовується |
|---|---|
| PostgreSQL 18 | так |
| Таблиці через Alembic (`api/alembic/`) | так |
| JWT у заголовку `Authorization: Bearer …` | так |
| Налаштування з env через Settings | обов’язкові без дефолтів: `DATABASE_URL`, `ALEMBIC_DATABASE_URL`, `JWT_SECRET` (без них старт падає з `RuntimeError`); опційно: `JWT_TTL_MINUTES` (дефолт 720, має бути > 0), `LOGIN_RATE_LIMIT` |
| Секрети й паролі БД | `.env` (у `.gitignore`, у git не комітиться); шаблон — `.env.example` із заглушками; `JWT_SECRET` краще `openssl rand -hex 32`. Старі значення з історії git на сервері не використовуй |
| Реєстр сторінок `api/app/pages.py` | так — роль за `code`, шлях, маршрути API |
| Окремий WebSocket | ні |

## Тести і лінт

| Шар | Інструмент | Як запускати |
|---|---|---|
| Інтерфейс | Vitest | у `web`: `npm test` |
| Інтерфейс lint | ESLint | у `web`: `npm run lint` |
| API | pytest | `docker compose run --rm --no-deps -v "${PWD}/api:/app" --entrypoint pytest api tests -q` |
| API lint | Ruff | `docker compose run --rm --no-deps -v "${PWD}/api:/app" --entrypoint ruff api check app tests` |

## Коротко

```
браузер → Nginx (web) → FastAPI/Uvicorn (api) → PostgreSQL (db)
                ↑
         React + Vite + Tailwind + shadcn
```

Документ рішень — [architecture.md](architecture.md). Черга робіт — [roadmap.md](roadmap.md). Правила агента — [AGENTS.md](../AGENTS.md).
