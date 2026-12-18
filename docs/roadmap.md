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

- [ ] Наряди → маршрути → облік простоїв і браку
- [x] Audit log для людей (таблиця `audit_events`, історія на сторінці «Люди»; далі — наряди тощо)

Готово, коли: наряди з маршрутами, облік простоїв і браку, audit log у БД; тести зелені; stack.md і чекбокси оновлені.

## Доменний беклог (після етапів 1–2)

- [ ] Довідник деталей
- [ ] Техпроцеси і маршрути деталей
- [ ] Запуск партії / контроль виконання
- [ ] Звіти

Верстати свідомо поза системою.
