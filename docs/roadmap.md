# Roadmap MES

Поточний етап і чекбокси. Після закриття кроку познач `[x]` і онови [stack.md](stack.md).

## Етап 1. Прибрати розбіжності та базова якість

- [x] pydantic-settings: `Settings` з обов’язковими `DATABASE_URL`, `ALEMBIC_DATABASE_URL`, `JWT_SECRET`; TTL токена `JWT_TTL_MINUTES` (> 0); без прямого `os.environ` у app; секрет з `.env` / `.env.example`
- [x] `cn` лише з `@/lib/utils` (clsx + tailwind-merge); npm-пакет `cn` і прямий `@radix-ui/react-slot` прибрані
- [x] Ruff (`api/pyproject.toml`), ESLint + Prettier у `web/`
- [x] Healthcheck db (`pg_isready`) і api (`/api/health`); `depends_on: condition: service_healthy`
- [x] Rate limiting на `/api/auth/login` (slowapi)

Готово, коли: усі тести зелені, `docker compose up` стартує з нуля, stack.md оновлено.

## Етап 2. Фронтенд-основа

- [x] TanStack Query, React Hook Form + Zod
- [x] shadcn: form, sonner, tabs, dropdown-menu, skeleton, data-table
- [x] openapi-typescript для генерації типів з OpenAPI

Готово, коли: одна сторінка (виконавці) переписана на нові інструменти.

## Етап 3. Доменні модулі

- [ ] Завдання → маршрути → облік простоїв і браку (ланцюжок з кольорами й часами кроків; сторінка «Облік» з фільтрами і пагінацією вже є)
- [x] Audit log для людей (таблиця `audit_events`, історія на сторінці «Люди»; далі — наряди тощо)
- [x] Audit log для деталей (`entity_type=part` у тій самій `audit_events`; історія на сторінці «Деталі»)

Готово, коли: наряди з маршрутами, облік простоїв і браку, audit log у БД; тести зелені; stack.md і чекбокси оновлені.

## Етап 3а. Автооновлення коду під час розробки

Зараз `docker compose up` збирає прод-образи: API без `--reload`, сайт — статичний Nginx. Після зміни файлів у `api/` або `web/` треба знову `--build`. Мета етапу: локально зберігати/змінювати код і одразу бачити результат у браузері без перезбірки.

### Задача

- [ ] Режим розробки поруч із прод-Compose: зміни в `api/` і `web/` підхоплюються самі (reload / HMR), прод-запуск і `scripts/deploy.ps1` не ламаються

### Що зробити

1. **Compose для розробки** — окремий файл поверх базового (наприклад `docker-compose.dev.yml` або `docker-compose.override.yml`), який не чіпає прод-конфіг у `docker-compose.yml`.
2. **API** — змонтувати `./api` у контейнер; Uvicorn з `--reload` (або еквівалент у `entrypoint` / окремий CMD лише для dev). Зміна `.py` → процес сам перезапускається.
3. **Web** — у dev не Nginx зі `dist`, а Vite (`npm run dev`) з volume на `./web`; HMR у браузері. Проксі `/api` на сервіс `api` (як зараз у `nginx.conf`).
4. **Порти** — зручний локальний URL (наприклад `:5173` для Vite або той самий `:80` через проксі); задокументувати команду запуску.
5. **Документація** — у `docs/stack.md` і `AGENTS.md`: команда dev vs прод; що оновлюється само, що ні (міграції Alembic, `npm install` нових пакетів, зміни Dockerfile — як і раніше перезбірка).

### Критерії готовності

- Зміна тексту на сторінці в `web/src/` з’являється в браузері без `docker compose build`.
- Зміна хендлера в `api/app/` підхоплюється без перезбірки образу API (перевірити запитом або UI).
- `docker compose up --build` (прод-шлях) як раніше: статичний сайт + Uvicorn без reload.
- Короткий опис у stack.md / AGENTS.md; цей чекбокс `[x]`.

Готово, коли: обидва шари оновлюються локально без `--build`, прод не змінений поведінкою.

## Доменний беклог (після етапів 1–2)

- [x] Довідник деталей
- [x] Техпроцеси і маршрути деталей (кроки `part_route_steps` з нормою і складністю 1–5 на крок)
- [x] Імпорт цехового Excel у `parts` / `operations` / `part_route_steps` (`scripts/import_parts_xlsx.py`)
- [x] Запуск партії / контроль виконання
- [x] Облік запущених деталей: кольори ланцюжка, часи кроків, сторінка з фільтрами і пагінацією
- [ ] Звіти

Верстати свідомо поза системою.
