# Стек MES

Що лежить у репозиторії і що реально підключено в коді. Версії — з `docker-compose.yml`, `Dockerfile`, `package.json` і `requirements.txt`.

## Запуск

| Що є | Версія / місце | Використовується |
|---|---|---|
| Docker Compose | `docker-compose.yml` | так — разом піднімає `db`, `api`, `web` (прод-збірка; автооновлення коду під час розробки — [roadmap етап 3а](roadmap.md#етап-3а-автооновлення-коду-під-час-розробки), ще ні) |
| PostgreSQL | 18 (`postgres:18`) | так — робоча база; healthcheck + `depends_on: service_healthy` |
| Python | 3.14 (`api/Dockerfile`) | так — образ API |
| Node.js | 26 (`web/Dockerfile`) | так — збірка інтерфейсу |
| Nginx | 1.28 (`web/Dockerfile`) | так — віддає зібраний сайт і проксує `/api` на API; тіло запиту на `/api/` до 11 МБ |
| Uvicorn | `api/entrypoint.sh` | так — після Alembic слухає `:8000` |
| Healthcheck API | `/api/health` | так — web чекає `service_healthy` |

Скрипти `scripts/deploy.ps1` (`-ReplaceDatabase` замінює базу сервера), `scripts/server-*.sh`, `scripts/backup.sh`, `scripts/backup.ps1` є і використовуються для викладки та дампів. WebSocket у коді немає: сторінки дізнаються про зміни через SSE (`GET /api/events`).

## Інтерфейс (`web/`)

| Що є | Версія | Використовується |
|---|---|---|
| React | 19 | так |
| TypeScript | 5.9 | так |
| Vite | 8 | так — `dev`, `build`, `preview` |
| React Router | 7 (`react-router-dom`) | так — `BrowserRouter`, `Link`, `useLocation` |
| TanStack Query | 5 | так — `QueryClientProvider`, сторінки «Виконавці», «Операції», «Завдання», «Оператор», «Облік», «Огляд», завдання виконавця |
| TanStack Table | 8 | так — `DataTable` |
| React Hook Form + Zod + `@hookform/resolvers` | RHF 7, Zod 4 | так — форми призначень, браку й передачі на «Завдання», закриття операції виконавця й оператора |
| openapi-typescript | 7 | так — `web/src/api/schema.d.ts` з `web/openapi.json` |
| Tailwind CSS | 4 (`@tailwindcss/vite`) | так — стилі в `src/index.css` |
| shadcn/ui | CLI `shadcn` 4, стиль `radix-nova` | так — примітиви в `web/src/components/ui/` |
| Radix UI | пакет `radix-ui` | так — кнопка, діалог, селект, чекбокс, label, badge, popover |
| cmdk | 1.1 | так — пошук у `command` (призначення операцій) |
| lucide-react | 1.90 | так — іконки в примітивах shadcn |
| sonner | 2 | так — тости (`Toaster`) |
| class-variance-authority | 0.7 | так — варіанти `button` і `badge` |
| clsx + tailwind-merge | через `cn` у `@/lib/utils` | так — злиття класів |
| Geist Variable | `@fontsource-variable/geist` | так — `--font-sans: "Geist Variable", system-ui` |
| tw-animate-css | 1.4 | так — імпорт у `index.css` |
| Vitest + Testing Library + jsdom | Vitest 4 | так — `npm test` |
| ESLint 9 + typescript-eslint | flat config | так — `npm run lint` |
| Prettier + prettier-plugin-tailwindcss | 3.x | так — `npm run format` |

Примітиви shadcn: `button`, `input`, `label`, `card`, `table`, `dialog`, `select`, `checkbox`, `badge`, `textarea`, `sonner`, `tabs`, `dropdown-menu`, `skeleton`, `field`, `separator`, `form`, `data-table`, `sidebar`, `sheet`, `avatar`, `breadcrumb`, `tooltip`, `scroll-area`, `popover`, `command`, `input-group`, `pagination`. Каркас: `AppShell` + хук `use-mobile`.

Типи API: `npm run openapi` (потрібен актуальний `web/openapi.json` з FastAPI `/openapi.json`, збережений з відступами).

Повний розпис стилів, бібліотек і модулів — у розділі [Стилі інтерфейсу](#стилі-інтерфейсу) нижче.

### Прибрано з залежностей

| Пакет | Примітка |
|---|---|
| `cn` | замінено на `clsx` + `tailwind-merge` у `web/src/lib/utils.ts` |
| `@radix-ui/react-slot` | не імпортувався; `Slot` береться з `radix-ui` |

## Стилі інтерфейсу

Усе оформлення дашборда зібрано в `web/`. Окремої UI-бібліотеки (MUI, Ant Design, Chakra тощо) немає: лише Tailwind CSS 4 + shadcn/ui (стиль `radix-nova`) поверх Radix. Інша UI-бібліотека не підключається.

### Як з’єднані шари

```
AppShell (web/src/components/app-shell.tsx) — меню, хедер, вихід
  → сторінка-модуль (web/src/pages/) — лише вміст
      → примітив shadcn (web/src/components/ui/)
          → класи Tailwind + CSS-змінні теми (src/index.css)
          → поведінка Radix (пакет radix-ui)
          → іконки lucide-react
      → сітка й відступи сторінки — класи Tailwind напряму
      → злиття className — cn() з @/lib/utils (clsx + tailwind-merge)
```

Підключення в збірці:

| Файл | Роль |
|---|---|
| `web/vite.config.ts` | плагін `@tailwindcss/vite`; алиас `@` → `web/src` |
| `web/src/main.tsx` | імпортує `./index.css` один раз на старті |
| `web/src/index.css` | імпорти Tailwind / анімацій / shadcn / шрифту; тема і базові стилі |
| `web/components.json` | конфіг CLI shadcn: стиль, колір, CSS, алиаси |
| `web/src/lib/utils.ts` | функція `cn` для злиття класів |
| `web/.prettierrc.json` | `prettier-plugin-tailwindcss` — сортує класи Tailwind при `npm run format` |

### Бібліотеки й модулі стилів

| Пакет | Версія (з `package.json`) | Навіщо |
|---|---|---|
| `tailwindcss` | 4.1 | utility-класи (`flex`, `gap-4`, `bg-background` …) |
| `@tailwindcss/vite` | 4.1 | плагін Vite: без окремого `tailwind.config.js` |
| `shadcn` | 4.24 | CLI і CSS-шар (`shadcn/tailwind.css`); примітиви лежать у репо, не в npm як «готовий UI» |
| `radix-ui` | 1.8 | примітиви доступності: Slot, Dialog, Select, Checkbox, Label, Popover тощо |
| `cmdk` | 1.1 | пошуковий список у `command` |
| `class-variance-authority` (`cva`) | 0.7 | варіанти вигляду (`button`: default/outline/…; `badge`) |
| `clsx` | 2.1 | умовні класи в `cn` |
| `tailwind-merge` | 3.4 | у `cn` прибирає конфлікти Tailwind-класів |
| `lucide-react` | 1.90 | іконки в примітивах і на сторінках (`iconLibrary: lucide` у `components.json`) |
| `sonner` | 2.0 | тости; обгортка shadcn — `web/src/components/ui/sonner.tsx` |
| `tw-animate-css` | 1.4 | анімації (відкриття діалогу тощо), імпорт у `index.css` |
| `@fontsource-variable/geist` | 5.3 | шрифт інтерфейсу, запасний `system-ui` |
| `prettier-plugin-tailwindcss` | 0.7 | dev: порядок класів у розмітці |

Утиліта злиття класів (єдине місце для `cn`):

```ts
// web/src/lib/utils.ts
import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
```

### Точка входу CSS (`web/src/index.css`)

Імпорти на початку файлу:

1. `tailwindcss` — ядро Tailwind 4  
2. `tw-animate-css` — анімації  
3. `shadcn/tailwind.css` — базові утиліти/шари shadcn  
4. `@fontsource-variable/geist` — шрифт Geist; `--font-sans` задає `"Geist Variable", system-ui`

Далі в тому ж файлі:

| Блок | Зміст |
|---|---|
| `@custom-variant dark` | темна тема через клас `.dark` (змінні є; дашборд за замовчуванням світлий) |
| `@theme inline` | мапінг CSS-змінних на токени Tailwind (`--color-background`, `--radius-*`, `--font-sans`) |
| `:root` | світла виробнича палітра: фон `#f6f6f4`, `primary` `#185fa5`, токени станів `--state-*`, токени графіків `--chart-*`, `--radius: 0.375rem` |
| `.dark` | темна палітра тих самих імен змінних |
| `@layer base` | `border-border`, `bg-background text-foreground` на `body`, `font-sans` на `html`, основний текст 13px |

Кольори в розмітці беруться з токенів теми (`bg-primary`, `text-muted-foreground`, `border-border`, `bg-state-work`, `bg-chart-fill` …), не з «сирих» hex у сторінках. Палітра плоска: теплий сірий фон, колір означає стан операції, головна кнопка на `primary`. Графіки на «Обліку» й «Огляді» малюють CSS без окремої бібліотеки. Спільні кольори (`Tint`: токени `--state-*`, `--tint-*`, `--solid-*`) — у `web/src/components/tint.ts`, картки, плитки з іконкою, смуги, аватари й позначка «Наживо» — у `web/src/components/visuals.tsx`; синій означає роботу, зелений — готово, жовтий — увагу, червоний — проблему. Каркас після входу — `AppShell` (`web/src/components/app-shell.tsx`): ліве меню shadcn `Sidebar` з пунктів `pages`, хедер і вихід у футері меню.

**Нові блоки / модулі** — тільки під цей каркас: сторінка в `web/src/pages/` + запис у `api/app/pages.py` (+ іконка в `pageIcons`). Не додавай власне меню, хедер з «Вийти» чи другий layout. Вхід і missing-role — поза shell. Skill: `.agents/skills/add-page/SKILL.md`.

### Конфіг shadcn (`web/components.json`)

| Поле | Значення | Значення для проєкту |
|---|---|---|
| `style` | `radix-nova` | візуальний стиль примітивів |
| `tsx` | `true` | компоненти TypeScript/React |
| `rsc` | `false` | без React Server Components (Vite SPA) |
| `tailwind.css` | `src/index.css` | куди пишеться/читається тема |
| `tailwind.baseColor` | `neutral` | нейтральна база |
| `tailwind.cssVariables` | `true` | тема через CSS-змінні |
| `iconLibrary` | `lucide` | іконки Lucide |
| `registries` | `{}` | додаткові реєстри; `@shadcn` завжди вбудований |
| aliases | `@/components`, `@/components/ui`, `@/lib/utils` … | імпорти як у коді |

Новий примітив додавати лише CLI з каталогу `web` (не копіювати з пам’яті):

```bash
cd web
npx shadcn@latest add input label card table
```

Skill агента: `.agents/skills/add-shadcn-component/SKILL.md`. Правило Cursor: `.cursor/rules/shadcn-ui.mdc`.

### MCP shadcn (Cursor)

Сервер MCP дає агенту доступ до реєстру компонентів: перегляд, пошук, встановлення через CLI.

| Що | Де |
|---|---|
| Конфіг MCP | `.cursor/mcp.json` (проєктний, не глобальний) |
| Команда | `npx shadcn@latest mcp --cwd web` |
| `--cwd web` | щоб читати `web/components.json` і ставити файли в `web/src/components/ui/` |
| Реєстр за замовчуванням | `@shadcn` → `https://ui.shadcn.com/r/styles/{style}/{name}.json` (вбудований, у `registries` не дублювати) |
| Додаткові реєстри | поле `registries` у `web/components.json` (`@namespace` → URL з `{name}`) |
| Приватний реєстр | URL + `headers` з `${ENV_VAR}`; змінні в `web/.env.local` (у git не комітити) |

Після додавання `.cursor/mcp.json` увімкни сервер **shadcn** у Cursor Settings → MCP (зелена точка). Без увімкнення інструменти MCP недоступні.

Приклади запитів агенту: «покажи компоненти з реєстру shadcn», «додай Dialog і Tabs», «знайди форму логіну в реєстрі».

Сторонній реєстр (приклад у `components.json`):

```json
"registries": {
  "@acme": "https://registry.acme.com/{name}.json"
}
```

Потім: `npx shadcn@latest add @acme/header` або той самий запит через MCP.

### Примітиви в репозиторії

Каталог: `web/src/components/ui/`. Імпорт: `@/components/ui/<name>`.

| Файл | Призначення |
|---|---|
| `button.tsx` | кнопка; `cva` + `Slot` з `radix-ui` |
| `input.tsx`, `textarea.tsx` | текстові поля |
| `label.tsx` | підпис поля |
| `checkbox.tsx` | прапорець |
| `select.tsx` | випадаючий список |
| `card.tsx` | картка-контейнер |
| `table.tsx` | таблична розмітка |
| `data-table.tsx` | таблиця даних (TanStack Table + shadcn) |
| `dialog.tsx` | модальне вікно |
| `dropdown-menu.tsx` | контекстне / випадаюче меню |
| `tabs.tsx` | вкладки |
| `badge.tsx` | мітка; варіанти через `cva` |
| `popover.tsx` | спливаюча панель |
| `command.tsx` | пошук і список команд (`cmdk`) |
| `input-group.tsx` | поле з аддонами (для `command`) |
| `skeleton.tsx` | плейсхолдер завантаження |
| `separator.tsx` | роздільник |
| `field.tsx`, `form.tsx` | поля й обгортка форм (з React Hook Form на сторінках) |
| `sonner.tsx` | тости |
| `sidebar.tsx` | ліве меню застосунку |
| `sheet.tsx` | бічна панель (мобільне меню) |
| `avatar.tsx` | аватар користувача |
| `breadcrumb.tsx` | шлях сторінок |
| `tooltip.tsx` | підказки (згорнутий сайдбар) |
| `scroll-area.tsx` | область прокрутки |
| `pagination.tsx` | сторінки списку деталей |

Каркас: `web/src/components/app-shell.tsx`. Хук: `web/src/hooks/use-mobile.ts`.

Правило використання: кнопки, поля, таблиці, картки, діалоги, селекти — через ці примітиви. Сітку й відступи сторінки (`flex`, `grid`, `gap-*`, `p-*`) можна писати Tailwind напряму. Сирий `<button>` / `<input className="h-10 rounded-md border …">` замість наявного примітиву — ні.

### Що не входить у шар стилів

| Залежність | Роль | Зв’язок зі стилями |
|---|---|---|
| React Hook Form + Zod | валідація форм | стилі полів — через `form` / `field` / `input` shadcn |
| TanStack Table | логіка колонок і рядків | відображення — `table` / `data-table` |
| TanStack Query | запити до API | на стилі не впливає |
| React Router | маршрути сторінок | на стилі не впливає |

## API (`api/`)

| Що є | Версія | Використовується |
|---|---|---|
| FastAPI | 0.166 | так — люди, вхід, операції, виконавці, історія змін |
| openpyxl | ≥3.1 | так — розбір цехового Excel на сторінці «Імпорт» і в `scripts/import_parts_xlsx.py` |
| python-multipart | ≥0.0.20 | так — завантаження `.xlsx` на `POST /api/parts/import` |
| SQLAlchemy (asyncio) | 2.1 | так — моделі й сесія |
| asyncpg | ≥0.30 | так — `DATABASE_URL` |
| Alembic | 1.20 | так — міграції при старті (`parts` / `part_route_steps`; складність операції з 0015; наряди `orders` / `order_steps` з 0016; чернетка, терміновість, поломка з 0017; підтягування `spent_minutes` із закритих операцій і робочих відрізків між паузами з 0018–0021; журнал імпорту `parts_import_runs` з 0022; команди кроків, черга виконавця і `operator_undo` з 0023–0024; виключення передачі `order_step_exclusions` з 0025; причина незапуску `orders.dispatch_note` з 0026; коди деталей застосування імпорту з 0027) |
| psycopg | ≥3.2 | так — `ALEMBIC_DATABASE_URL` |
| Pydantic | з FastAPI | так — `app/schemas.py` |
| pydantic-settings | ≥2.6 | **так, використовується** — `app/settings.py` (`Settings`, `get_settings` на старті app) |
| PyJWT | ≥2.10 | так — токен HS256, TTL з `JWT_TTL_MINUTES` |
| slowapi | ≥0.1.9 | так — ліміт на `POST /api/auth/login` (`LOGIN_RATE_LIMIT`) |
| pytest + pytest-asyncio + httpx | pytest ≥8 | так — `api/tests/` на `mes_test`; для другої робочої папки іншу базу задає `MES_TEST_DB` (назва з `mes_test`) |
| Ruff | ≥0.14 | так — `api/pyproject.toml`, `ruff check app tests` |

## Дані й доступ

| Що є | Використовується |
|---|---|
| PostgreSQL 18 | так |
| Таблиці через Alembic (`api/alembic/`) | так — зокрема `roles`, `users`, `operations`, `user_operations`, `parts`, `part_route_steps` (з `complexity` на кроці), `orders`, `order_steps`, `order_step_assignees`, `order_step_exclusions`, `executor_queue_items`, `operator_undo`, `audit_events`, `parts_import_runs`. Колонки, ключі й діаграми — [database.md](database.md) |
| Імпорт деталей з Excel | так — сторінка `/parts-import` в адміна, начальника цеху, заступника і технолога; файл `.xlsx` до 10 МБ: аркуш «Довідник деталей» або файл 1С `TDSheet` (лише механічний цех; якщо є «Операци ТВ», беруться лише рядки з цією назвою; норма з «Норма часу на одиницю», Тшт коли цієї колонки немає або клітинка порожня; кроки сортуються за номером; маршрут імпорту: порядок із файлу, лише початкові «зачищення, відрізна» міняються місцями; інакше «Операція» і Тшт; секунди в хвилини; префікс `005_` знімається; перегляд звіряє операції зі спеціалізаціями виконавців і рахує ЧПК; на перегляді пошук, сторінки списку, «Вибрати всі» / «Зняти всі»; режим «лише вибрані» тримає код з файлу після правки); перегляд з лічильниками, списками змін і різницею маршруту, правка коду, назви й маршруту нових і змінених позицій до застосування (у режимі «лише маршрути» лише маршрут), `preview_token`, режими `all` / `new_only` / `routes_only` / `selected` (лічильники, списки й нові операції лише для рядків у вибраному режимі), прапорець реактивації, підтвердження застосування; застарілий токен дає 409; маршрут без змін не переписується; вивантаження активного довідника й шаблон `.xlsx`; рядок деталі без операції розбір приймає як деталь без операцій; журнал успішних застосувань у `parts_import_runs` (клік по рядку показує коди доданих і змінених деталей); варіанти одного креслення мають коди без `#2`; зайнятий цільовий код перегляд показує в помилках і дає відкрити деталь; скрипт dump/import читає наявні коди з бази, щоб основний варіант лишався на поточній назві; без доступу до довідника розбір зупиняється. Сторінка також читає `operations.list` для селекта маршруту. Скрипт `scripts/import_parts_xlsx.py` лишається (xlsx → JSON / БД; за замовчуванням лише нові коди; `--replace` / `--reactivate`; файл Excel у git не класти) |
| Пагінація списку деталей | так — `GET /api/parts` → `{items,total,limit,offset}` (за замовчуванням 50); у рядку є `route_preview`; фільтр `dupes=true` лишає варіанти одного креслення з кодом через `·` |
| Деталі | так — сторінка `/parts` в адміна, начальника цеху, заступника і технолога: вкладки Каталог / Без маршруту / Дублікати, список зі скороченим маршрутом і картка деталі праворуч; сторінка тримає висоту екрана, список і картка гортаються всередині, сторінками по 50; «Додати» і «Редагувати» — бокова панель; проста схема-заглушка креслення і цехові поля; операцію маршруту й фільтр обирають combobox із пошуком, як призначення на «Виконавці» |
| Операції | так — сторінка `/operations`: плитки груп із кількістю як фільтр, пошук, стан, сортування; група зберігається в `operations.group_code` (12 сталих груп), її вибирають у формі, а для нової операції й імпорту підказує назва (`api/app/operation_groups.py`, `web/src/pages/operation-groups.ts`); схожі назви (регістр, розділові знаки, російське написання) показує разом і попереджає про них у формі; `GET /api/operations` віддає `routes_count` (маршрути деталей) і `people_count` (активні виконавці), «Нікого» з позначкою уваги — коли операція є в маршруті, а виконати її нікому |
| Пагінація списку виконавців | так — `GET /api/executors` → `{items,total,limit,offset}` (за замовчуванням 50); на сторінці «Виконавці» по 20; у рядку є `operations` і `absence`; операції рядка показано за групами: одна — назвою, кілька з групи — кількістю з підказкою, «Інші» — завжди назвами; вигляд «Матриця» показує активних людей проти груп операцій і попереджає, коли групу вміє лише одна людина; у панелі можна відмітити кілька операцій і додати їх разом або вставити список назв (довгі назви з комами зіставляються цілком); уже призначену вимкнену операцію видно під рядком із позначкою «вимкнена», її можна лишити або прибрати; список шукають і фільтрують за станом, рівнем кваліфікації, операцією та наявністю операцій |
| Завдання | так — сторінка `/orders` в адміна, начальника цеху, заступника, майстрів, розподілювача і диспетчера: картки нарядів з ланцюжком операцій, вставка рядків з Excel над таблицею додавання (назва, кількість, проєкт; правка клітинок; цехові підписи `код_назва {X}`), чернетка і запуск (картка чернетки підсвічена, після невдалого розподілу — рожевим), терміновість, перший клік по операції бере її в роботу, другий закриває; різання і зачищення в маршруті з різанням після запуску, коли стають поточною операцією, і під час повторного розподілу закриваються самі з нульовим браком і журналом; взяту в роботу операцію автозакриття не чіпає; хвилини різання й зачищення не множаться на кількість; брак окремою кнопкою з обов’язковою причиною, після браку картка показує залишок, закриту операцію виправляють поки наступну не взято, поломка, зняття з роботи, передача невзятої операції через handoff виконавцю тієї самої сім’ї без відсутніх, пауза, відновлення і скасування, друк маршрутних листів з браком і CSV; хедер каркаса і панель сторінки лишаються зверху під час прокрутки; фільтр «Жодна операція не зроблена» показує чернетки й запущені наряди без жодної закритої операції; дані з `GET /api/orders?drafts=true`. На операції стоїть один призначений виконавець; чернетка лишається без призначених, передача на чернетці лише знімає людину з кроку. Якщо маршрут розподілити не можна, наряд лишається чернеткою з `dispatch_note` (до 500 символів). Картка показує одного виконавця на операцію, сусідні операції того самого виконавця в ланцюжку зібрані в одну клітинку, і унікальний ланцюжок прізвищ. Передача невзятої операції — через `GET /api/order-steps/{id}/candidates` у межах сім’ї робіт. У виконавця «Мої завдання»: список у збереженому порядку черги, спочатку «Взяв у роботу», після взяття «Зробив» з тими самими причинами браку; на поломці «Зробив» сховано; поки є операція у роботі, другу взяти не можна; взяти крок може лише призначений |
| Проєкти | так — сторінка `/projects` в адміна, начальника цеху, заступника (редагують), майстрів, розподілювача і диспетчера (переглядають): список зі строком, датою готовності й запасом; графік відкритих нарядів за робочими годинами, ланцюжок операцій, готовність за днями, залишок роботи за операціями; «Додати деталь» створює наряд з усім маршрутом. `GET/POST /api/projects`, `GET/PATCH/DELETE /api/projects/{id}`; у `POST /api/orders` проєкт можна вказати назвою (`project`) або номером (`project_id`) |
| Оператор | так — сторінка `/operator` в адміна, начальника цеху, заступника, майстрів, розподілювача і диспетчера: черга одного виконавця, групи «Зроблено», «У роботі», «Термінові», «Можна взяти», «Чекають попередніх кроків»; у рядку кнопки «✓ Можна взяти», «✓ Зроблено» і «Полагоджено», у меню «⋮» ще «▶ Передати в роботу»; незапущений рядок підсвічений і показує першу операцію, яку цей виконавець може зробити; запуск, закриття кількостями (придатні, брак і причина), зняття з роботи, терміновість, передача невзятого кроку виконавцю тієї самої сім’ї з `GET /api/order-steps/{id}/candidates`, порядок перетягуванням і друк; «↶» скасовує останню дію, якщо стан після неї не змінювався, зокрема створення чернетки, видалення наряду і порядок черги; застарілий знімок знімається і не блокує попередні дії; дані з `GET /api/operator/executors`, `GET /api/operator/queue` і `PUT /api/operator/queue/order`; «Зупинити» з причиною і «Перервати зараз» для термінової |
| Облік | так — сторінка `/accounting` в адміна, начальника цеху, заступника, майстрів, розподілювача і диспетчера: вкладки Зведення / Наряди / Деталі / Виконавці / Проєкти / Час / Історія; на зведенні лічильники з іконками, стовпчики готовності відкритих нарядів, «Потребує уваги», смуги стану й проєктів без окремої бібліотеки графіків; сторінка оновлюється сама раз на хвилину й показує вік даних; журнал згруповано за днями, вигляд рядка — за дією (`accounting-look.ts`); наведення показує підказку, клік по графіку відкриває список нарядів під ним, повторний клік ховає; клік по наряду, деталі, виконавцю чи рядку журналу відкриває повні дані в панелі праворуч (`accounting-panel.tsx`), з картки можна перейти в наряд і повернутися кнопкою «Назад»; рядок без картки показує, що картки немає; пошук, фільтр стану й виконавця (`assignee_id`), пагінація по 50; наряди, деталі й проєкти — рядки з іконкою, смугою і позначкою браку, виконавці — картки (`accounting-rows.tsx`); у картці наряду маршрут ланцюжком: робота проти норми, черга, причина простою і брак кожної операції; «Час» — смуги робота / черга / простій з рискою норми (`accounting-time.tsx`, `time-bar.tsx`); хвилини очікування й календар відкритого наряду оновлюються навіть без запущеного годинника; журнал за 48 годин з `GET /api/accounting/history` (взяття й закриття з audit, кількості й виконавець на момент події) |
| Огляд | так — сторінка `/overview` в адміна, начальника цеху, заступника, майстрів, розподілювача і диспетчера: кільце середнього навантаження цеху, лічильники, блок «Потребує дії» і смуги завантаженості до 960 хв із фільтром «Усі / Перевантажені / Без роботи», без окремої бібліотеки графіків; оновлюється сама раз на хвилину; наведення на рядок людини показує хвилини, операції й відсоток; дані з `GET /api/parts`, `GET /api/orders`, `GET /api/orders/load`, `GET /api/summary/finished-steps` (закриті операції за сім днів цеху, разом з автоматично закритими) і `GET /api/summary/sections` (відкриті хвилини виконавців на роботі проти 960 хв на кожного); обидва підсумки під правом `summary.read`, його мають «Огляд» і «Дільниці»; «Розвантажити» відкриває «Оператор» із найзавантаженішою людиною (`/operator?executor=`); клік по лічильнику відкриває «Деталі», «Завдання» або «Облік» з фільтром; без сторінки «Деталі» в ролі її лічильники не клікабельні |
| Гід і демо | так — сторінка `/guide` в адміна, начальника цеху, заступника і «Демо»; стенд `docker-compose.demo.yml` на порту 8080 із базою `mes_demo` |
| Ролі й професії | так — 14 ролей у `roles`; сторінка `/professions` в адміна, начальника цеху і заступника, `GET/POST/PUT/DELETE /api/professions`; `PUT` змінює лише надіслані поля; `PUT /api/users/profession` призначає професію кільком людям; `people` у відповіді — хто має професію; право `users.admins` (роль, картка і код адміна) має лише адмін |
| Дільниці | так — сторінка `/sections` в адміна, начальника цеху і заступника, у картці — завантаження виконавців, `GET/POST/PUT/DELETE /api/sections` (майстри: у `POST` повний `master_ids`, у `PUT` лише різниця `add_master_ids` / `remove_master_ids`); `PUT /api/users/section` переводить кількох людей; у картці `section_id` для працівника, для майстра під час реєстрації `led_section_ids`, далі лише різниця `add_led_section_ids` / `remove_led_section_ids` |
| Табель | так — сторінка `/timesheet`; `GET /api/timesheet` (до 31 дня), `/api/timesheet/absences`, `/extra` (`PATCH /extra/{id}` змінює запис), `/schedules`, `/assignments`; `?preview=true` показує передачу роботи без збереження; присутність оновлює фонова задача API раз на хвилину. `POST /api/timesheet/memo` складає службову `.docx` без сторонніх бібліотек, типовий адресат — `MEMO_ADDRESSEE` |
| Час і черга | так — правила в [work-time.md](work-time.md); `POST /api/order-steps/{id}/stop`, `/resume`, `/start-now`; `GET /api/orders/live` (стан зараз і дата готовності), `/api/orders/{id}/time`, `/api/orders/{id}/hot-preview`; `GET /api/me/queue`, `POST /api/me/extra`; `GET /api/stops`, `PUT /api/stops/{id}/reason`, `POST /api/stops/{id}/fix` — сторінки «Механік» і «Зупинки»; `GET /api/accounting/time` |
| Брак і партії | так — `POST /api/order-steps/{id}/scrap` (виконавець), `GET /api/scraps`, `POST /api/scraps/{id}/decide` і `/reopen` (лише майстри, право `scraps.decide`); список на сторінках «Механік» і «Брак і зупинки»; підсумок головного наряду з партіями — поле `family` у `GET /api/orders` і `/api/orders/{id}`, на «Завданнях» і в «Обліку» |
| Audit log людей | так — `GET /api/users/{id}/history` для наявної людини; запис при створенні / зміні / видаленні / операціях (видалення в журналі є, з UI після delete не відкрити) |
| JWT у заголовку `Authorization: Bearer …` | так |
| Налаштування з env через Settings | обов’язкові без дефолтів: `DATABASE_URL`, `ALEMBIC_DATABASE_URL`, `JWT_SECRET` (без них старт падає з `RuntimeError`); опційно: `JWT_TTL_MINUTES` (дефолт 720, має бути > 0), `LOGIN_RATE_LIMIT` |
| Секрети й паролі БД | `.env` (у `.gitignore`, у git не комітиться); шаблон — `.env.example` із заглушками; `JWT_SECRET` краще `openssl rand -hex 32`. Старі значення з історії git на сервері не використовуй |
| Реєстр сторінок `api/app/pages.py` | так — роль за `code`, шлях, маршрути API |
| Миттєве оновлення сторінок | так — SSE `GET /api/events` (кожному, хто увійшов): лише назви розділів `orders`, `people`, `catalog`, `timesheet`, де щойно щось записали; дані сторінка бере звичайним запитом. Сервер — `api/app/live.py`, сторінка — `web/src/api/live-updates.ts`. Підписники в пам'яті одного процесу Uvicorn; таймери сторінок лишаються запасним варіантом. Важкі відповіді (`GET /api/orders`, `/api/orders/live`, прогноз) після зміни рахуються раз на всіх (`api/app/shared.py`); nginx стискає JSON |
| Окремий WebSocket | ні |

## Тести і лінт

| Шар | Інструмент | Як запускати |
|---|---|---|
| Інтерфейс | Vitest | у `web`: `npm test` |
| Інтерфейс lint | ESLint | у `web`: `npm run lint` |
| API | pytest | `docker compose run --rm --no-deps -v "${PWD}/api:/app" -v "${PWD}/scripts:/scripts:ro" --entrypoint pytest api tests -q` |
| API lint | Ruff | `docker compose run --rm --no-deps -v "${PWD}/api:/app" --entrypoint ruff api check app tests` |

## Коротко

```
браузер → Nginx (web) → FastAPI/Uvicorn (api) → PostgreSQL (db)
                ↑
         React + Vite + Tailwind + shadcn
```

Документ рішень і карта папок — [architecture.md](architecture.md). Схема бази — [database.md](database.md). Черга робіт — [roadmap.md](roadmap.md). Правила агента — [AGENTS.md](../AGENTS.md).
