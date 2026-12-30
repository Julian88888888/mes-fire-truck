# База даних MES

Схема PostgreSQL 18. Таблиці створює лише Alembic (`api/alembic/`), моделі — `api/app/models.py`. Цей документ описує **поточну** схему після ревізії `0036_demo_role`. Жива база `mes` і тестова `mes_test` мають ту саму структуру.

Діаграми нижче — Mermaid ER. Їх малює GitHub і перегляд Markdown у редакторі. Повний розбір кожної таблиці йде після діаграм.

Робоча база на сервері: [architecture.md → База на сервері](architecture.md#база-на-сервері). Зміна схеми: нова міграція, старі файли не правлять.

## Що є в базі

| Об’єкт | Роль |
|---|---|
| 22 робочі таблиці | дані продукту |
| `alembic_version` | один рядок з номером останньої міграції |
| `orders_number_seq` | лічильник номерів нарядів (`Н-0001`, `Н-0002` …) |
| identity-послідовності | `id` таблиць з автономером (`roles_id_seq`, `users_id_seq` …) |

Робочі таблиці за змістом:

| Група | Таблиці |
|---|---|
| Люди і ролі | `roles`, `professions`, `sections`, `section_masters`, `users`, `user_operations` |
| Довідник | `operations`, `parts`, `part_route_steps` |
| Наряди | `projects`, `orders`, `order_steps`, `order_step_assignees`, `order_step_exclusions`, `order_step_stops`, `order_scraps` |
| Черга і скасування | `executor_queue_items`, `operator_undo` |
| Табель | `work_schedules`, `work_schedule_versions`, `work_schedule_breaks`, `user_schedules`, `absences`, `extra_work` |
| Журнали | `audit_events`, `parts_import_runs` |

Верстатів у схемі немає. Паролів немає: вхід за `users.employee_code`.

## Загальна карта зв’язків

Суцільний зовнішній ключ є там, де таблиця вказує `FK`. Журнал `audit_events` тримає `entity_id` **без** FK: після видалення людини чи наряду історія лишається.

```mermaid
erDiagram
    roles ||--o{ users : "role_id"
    professions |o--o{ users : "profession_id"
    sections |o--o{ users : "section_id"
    sections ||--o{ section_masters : "section_id"
    users ||--o{ section_masters : "user_id"
    users ||--o{ user_operations : "user_id CASCADE"
    operations ||--o{ user_operations : "operation_id"
    parts ||--o{ part_route_steps : "part_id CASCADE"
    operations ||--o{ part_route_steps : "operation_id"
    parts ||--o{ orders : "part_id"
    projects |o--o{ orders : "project_id"
    users |o--o{ orders : "created_by SET NULL"
    orders ||--o{ order_steps : "order_id CASCADE"
    orders |o--o{ orders : "parent_id"
    order_steps ||--o{ order_scraps : "step_id CASCADE"
    users |o--o{ order_scraps : "created_by, decided_by SET NULL"
    orders |o--o{ order_scraps : "rework_order_id, replace_order_id SET NULL"
    operations ||--o{ order_steps : "operation_id"
    users |o--o{ order_steps : "assignee_id SET NULL"
    users |o--o{ order_steps : "finished_by SET NULL"
    order_steps ||--o{ order_step_assignees : "step_id CASCADE"
    users ||--o{ order_step_assignees : "user_id CASCADE"
    order_steps ||--o{ order_step_exclusions : "step_id CASCADE"
    users ||--o{ order_step_exclusions : "user_id CASCADE"
    order_steps ||--o{ order_step_stops : "step_id CASCADE"
    users |o--o{ order_step_stops : "stopped_by, reason_by SET NULL"
    users ||--o{ executor_queue_items : "user_id CASCADE"
    order_steps ||--o{ executor_queue_items : "step_id CASCADE"
    users ||--o{ operator_undo : "actor_id CASCADE"
    users |o--o{ audit_events : "actor_id SET NULL"
    users |o--o{ parts_import_runs : "actor_id SET NULL"
    work_schedules ||--o{ work_schedule_versions : "schedule_id CASCADE"
    work_schedule_versions ||--o{ work_schedule_breaks : "version_id CASCADE"
    work_schedules ||--o{ user_schedules : "schedule_id"
    users ||--o{ user_schedules : "user_id CASCADE"
    users ||--o{ absences : "user_id CASCADE"
    users |o--o{ absences : "created_by SET NULL"
    users ||--o{ extra_work : "user_id CASCADE"
    users |o--o{ extra_work : "created_by, approved_by SET NULL"
```

Читання стрілок:

| Позначка | Значення |
|---|---|
| `\|\|--o{` | один батько, багато дітей; у дитини FK обов’язковий |
| `\|o--o{` | батько може бути порожнім (`NULL`) |
| `CASCADE` | видалення батька прибирає дочірні рядки |
| `SET NULL` | видалення батька лишає рядок, FK стає `NULL` |
| без підпису дії | PostgreSQL `NO ACTION`: батька не видалити, поки є діти |

## Люди, ролі і навички

```mermaid
erDiagram
    roles {
        int id PK
        varchar code UK
        varchar name UK
    }
    professions {
        int id PK
        varchar name UK
        boolean is_active
    }
    sections {
        int id PK
        varchar name UK
        boolean is_active
    }
    section_masters {
        int section_id PK_FK
        int user_id PK_FK
    }
    users {
        int id PK
        varchar surname
        varchar name
        varchar patronymic
        varchar phone
        varchar employee_code UK
        int role_id FK
        varchar status
        varchar absence
        int qualification_level
        int profession_id FK
        int section_id FK
    }
    user_operations {
        int user_id PK_FK
        int operation_id PK_FK
    }
    operations {
        int id PK
        varchar code UK
        varchar name
        boolean is_active
        varchar group_code
    }
    roles ||--o{ users : "одна поточна роль"
    professions |o--o{ users : "одна професія"
    sections |o--o{ users : "дільниця працівника"
    sections ||--o{ section_masters : ""
    users ||--o{ section_masters : "дільниці майстра"
    users ||--o{ user_operations : "призначені операції"
    operations ||--o{ user_operations : ""
```

Одна людина — одна роль (`users.role_id`). Код ролі стабільний, назва лише напис. Професія (`users.profession_id`) на доступ не впливає. Працівник має одну дільницю (`users.section_id`), майстер — перелік у `section_masters`; на доступ і розподіл дільниця не впливає. Навички — пари «людина + операція» в `user_operations`. Рівень кваліфікації лежить на людині (`qualification_level` 1–5), не на парі.

## Довідник деталей і маршрутів

```mermaid
erDiagram
    parts {
        int id PK
        varchar code UK
        varchar name
        boolean is_active
    }
    part_route_steps {
        int id PK
        int part_id FK
        int step_no
        int operation_id FK
        numeric norm_minutes
        int complexity
    }
    operations {
        int id PK
        varchar code UK
        varchar name
    }
    parts ||--o{ part_route_steps : "маршрут деталі"
    operations ||--o{ part_route_steps : "операція кроку"
```

Маршрут деталі — рядки `part_route_steps` з унікальним `(part_id, step_no)`. Норма в хвилинах і складність 1–5 живуть на кроці маршруту, не в картці операції. Назву операції в довіднику можна змінити: наряди тримають знімок `operation_code` і `operation_name` на момент копіювання.

Два варіанти одного креслення — два рядки `parts` з різними `code`. Код унікальний.

## Наряд, кроки, призначення, черга

```mermaid
erDiagram
    parts ||--o{ orders : "part_id"
    users |o--o{ orders : "created_by"
    orders ||--o{ order_steps : "скопійований маршрут"
    operations ||--o{ order_steps : "operation_id"
    users |o--o{ order_steps : "assignee_id"
    users |o--o{ order_steps : "finished_by"
    order_steps ||--o{ order_step_assignees : "поточний виконавець"
    users ||--o{ order_step_assignees : ""
    order_steps ||--o{ order_step_exclusions : "зняті передачею"
    users ||--o{ order_step_exclusions : ""
    users ||--o{ executor_queue_items : "порядок черги"
    order_steps ||--o{ executor_queue_items : ""
    orders {
        int id PK
        varchar number UK
        int part_id FK
        int quantity
        date planned_on
        varchar status
        boolean hot
        int project_id FK
        varchar material
        int last_handoff_step_no
        varchar last_handoff_from
        varchar last_handoff_to
        varchar dispatch_note
        int created_by FK
        int parent_id FK
        varchar batch_kind
    }
    order_steps {
        int id PK
        int order_id FK
        int step_no
        int operation_id FK
        varchar operation_code
        varchar operation_name
        numeric norm_minutes
        int qty_in
        int qty_good
        int qty_scrap
        varchar scrap_note
        numeric planned_minutes
        int assignee_id FK
        varchar status
        boolean broken
        int spent_minutes
        int spent_seconds
        timestamptz clock_started_at
        int finished_by FK
    }
    order_step_assignees {
        int step_id PK_FK
        int user_id PK_FK
    }
    order_step_exclusions {
        int step_id PK_FK
        int user_id PK_FK
    }
    executor_queue_items {
        int user_id PK_FK
        int step_id PK_FK
        int position
    }
```

Потік даних наряду:

1. Створюють `orders` на деталь `parts`. Маршрут копіюють у `order_steps` (номер кроку, операція, знімок коду й назви, норма).
2. Чернетка має `status = draft`. Якщо розподілити маршрут не вдалося, причина лежить у `dispatch_note`.
3. Після запуску на операцію ставлять одного виконавця: `order_steps.assignee_id` і той самий `user_id` у `order_step_assignees`.
4. Передача всередині сім’ї робіт знімає людину в `order_step_exclusions`, щоб її знову не поставили на цей крок.
5. Порядок робіт виконавця — `executor_queue_items.position`.
6. Закриття пише `qty_good`, `qty_scrap`, `scrap_note`, `finished_by`, `finished_at` і накопичений час `spent_minutes` + `spent_seconds`.
7. Кожен запис браку — рядок `order_scraps`. Рішення майстра створює партії: `orders` із `parent_id` головного наряду.

Наступна операція відкривається після закриття попередньої. Це правило застосунку; у схемі кроки лише впорядковані `step_no`.

## Журнали

```mermaid
erDiagram
    users |o--o{ audit_events : "actor_id SET NULL"
    users |o--o{ parts_import_runs : "actor_id SET NULL"
    users ||--o{ operator_undo : "actor_id CASCADE"
    audit_events {
        int id PK
        timestamptz created_at
        int actor_id FK
        varchar entity_type
        int entity_id
        varchar action
        varchar field
        varchar old_value
        varchar new_value
    }
    parts_import_runs {
        int id PK
        timestamptz created_at
        int actor_id FK
        varchar filename
        varchar mode
        boolean reactivate
        int inserted
        int updated_parts
        int new_operations
        jsonb inserted_items
        jsonb updated_items
    }
    operator_undo {
        int id PK
        int actor_id FK
        timestamptz created_at
        varchar kind
        text snapshot
    }
```

`audit_events.entity_id` вказує на `users.id`, `parts.id`, `operations.id`, `projects.id` або `orders.id` залежно від `entity_type`. Зовнішнього ключа немає: журнал переживає видалення рядка.

`operator_undo` — стек знімків дій диспетчера. Скасування останньої дії порівнює поточний стан зі знімком `after`.

## Усі зовнішні ключі

| Звідки | Колонка | Куди | ON DELETE | Обов’язковий |
|---|---|---|---|---|
| `users` | `role_id` | `roles.id` | NO ACTION | так |
| `users` | `profession_id` | `professions.id` | NO ACTION | ні |
| `users` | `section_id` | `sections.id` | NO ACTION | ні |
| `section_masters` | `section_id` | `sections.id` | NO ACTION | так |
| `section_masters` | `user_id` | `users.id` | CASCADE | так |
| `user_operations` | `user_id` | `users.id` | CASCADE | так |
| `user_operations` | `operation_id` | `operations.id` | NO ACTION | так |
| `part_route_steps` | `part_id` | `parts.id` | CASCADE | так |
| `part_route_steps` | `operation_id` | `operations.id` | NO ACTION | так |
| `orders` | `part_id` | `parts.id` | NO ACTION | так |
| `orders` | `project_id` | `projects.id` | NO ACTION | ні |
| `orders` | `created_by` | `users.id` | SET NULL | ні |
| `orders` | `parent_id` | `orders.id` | NO ACTION | ні |
| `order_steps` | `order_id` | `orders.id` | CASCADE | так |
| `order_steps` | `operation_id` | `operations.id` | NO ACTION | так |
| `order_steps` | `assignee_id` | `users.id` | SET NULL | ні |
| `order_steps` | `finished_by` | `users.id` | SET NULL | ні |
| `order_step_assignees` | `step_id` | `order_steps.id` | CASCADE | так |
| `order_step_assignees` | `user_id` | `users.id` | CASCADE | так |
| `order_step_exclusions` | `step_id` | `order_steps.id` | CASCADE | так |
| `order_step_exclusions` | `user_id` | `users.id` | CASCADE | так |
| `order_step_stops` | `step_id` | `order_steps.id` | CASCADE | так |
| `order_step_stops` | `stopped_by` | `users.id` | SET NULL | ні |
| `order_step_stops` | `reason_by` | `users.id` | SET NULL | ні |
| `order_scraps` | `step_id` | `order_steps.id` | CASCADE | так |
| `order_scraps` | `created_by`, `decided_by` | `users.id` | SET NULL | ні |
| `order_scraps` | `rework_order_id`, `replace_order_id` | `orders.id` | SET NULL | ні |
| `executor_queue_items` | `user_id` | `users.id` | CASCADE | так |
| `executor_queue_items` | `step_id` | `order_steps.id` | CASCADE | так |
| `operator_undo` | `actor_id` | `users.id` | CASCADE | так |
| `audit_events` | `actor_id` | `users.id` | SET NULL | ні |
| `parts_import_runs` | `actor_id` | `users.id` | SET NULL | ні |
| `work_schedule_versions` | `schedule_id` | `work_schedules.id` | CASCADE | так |
| `work_schedule_breaks` | `version_id` | `work_schedule_versions.id` | CASCADE | так |
| `user_schedules` | `user_id` | `users.id` | CASCADE | так |
| `user_schedules` | `schedule_id` | `work_schedules.id` | NO ACTION | так |
| `absences` | `user_id` | `users.id` | CASCADE | так |
| `absences` | `created_by` | `users.id` | SET NULL | ні |
| `extra_work` | `user_id` | `users.id` | CASCADE | так |
| `extra_work` | `created_by` | `users.id` | SET NULL | ні |
| `extra_work` | `approved_by` | `users.id` | SET NULL | ні |

Наслідок `NO ACTION`: деталь з нарядами і операцію, що стоїть у маршруті чи в кроці наряду, база не видалить. Людину можна видалити: навички, черга, призначення й знімки скасування зникають каскадом; наряди й кроки лишаються з порожнім автором / виконавцем.

---

## Таблиці докладно

Типи — як у PostgreSQL. `identity` означає `integer GENERATED BY DEFAULT AS IDENTITY`. Час — `timestamp with time zone`.

### `roles` — довідник ролей

Стартові чотири рядки сіє міграція `0001`, коди додає `0010` / `0011`. `0028` перейменовує `manager` на «Начальник цеху» і додає дев’ять цехових ролей; їхній `id` видає база, тому шукай роль за `code`.

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `id` | identity | ні | номер |
| `code` | varchar(32) | ні | стабільний код для реєстру сторінок і доступу |
| `name` | varchar(100) | ні | напис на екрані |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `code`, `name` |

Поточні рядки:

| id | code | name |
|---|---|---|
| 1 | `admin` | Адмін |
| 2 | `manager` | Начальник цеху |
| 3 | `technologist` | Технолог |
| 4 | `executor` | Виконавець |
| — | `deputy_manager` | Заступник начальника цеху |
| — | `master_1` | Майстер 1 |
| — | `master_2` | Майстер 2 |
| — | `master_3` | Майстер 3 |
| — | `work_distributor` | Розподілювач робіт |
| — | `dispatcher` | Диспетчер |
| — | `mechanic` | Механік |
| — | `storekeeper_1` | Комірник 1 |
| — | `storekeeper_2` | Комірник 2 |
| — | `demo` | Демо |

Зв’язки: одна роль → багато людей. Роль з людьми база не видалить.

### `professions` — довідник професій

Стартових рядків немає, довідник ведуть на сторінці «Професії».

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `name` | varchar(200) | ні | | назва |
| `is_active` | boolean | ні | `true` | вимкнену не призначають, але в людей вона лишається |
| `created_at` | timestamptz | ні | `now()` | створення |
| `updated_at` | timestamptz | ні | `now()` | остання зміна |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE INDEX `uq_professions_name` | `lower(name)` |

Професію, яку має хоч одна людина, база не видалить.

### `sections` — дільниці цеху

Стартових рядків немає, довідник ведуть на сторінці «Дільниці».

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `name` | varchar(200) | ні | | назва |
| `is_active` | boolean | ні | `true` | на вимкнену нікого не ставлять, але хто на ній є, той лишається |
| `created_at` | timestamptz | ні | `now()` | створення |
| `updated_at` | timestamptz | ні | `now()` | остання зміна |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE INDEX `uq_sections_name` | `lower(name)` |

Дільницю, на якій є люди або майстри, база не видалить.

### `section_masters` — майстри дільниць

Багато до багатьох: майстер керує кількома дільницями, на дільниці може бути кілька майстрів.

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `section_id` | integer | ні | FK → `sections.id` |
| `user_id` | integer | ні | FK → `users.id`, `ON DELETE CASCADE` |

PK — пара колонок. Що людина має роль майстра (`master_1` … `master_3`), перевіряє API; зміна ролі прибирає зайві рядки. Перед зміною рядків API блокує самих людей за зростанням `id`, потім дільниці за зростанням `id`; новий код має тримати той самий порядок.

### `users` — люди

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `surname` | varchar(200) | ні | | прізвище |
| `name` | varchar(200) | ні | | ім’я; порожній рядок, якщо не вказали |
| `patronymic` | varchar(200) | ні | `''` | по батькові |
| `phone` | varchar(32) | ні | | один номер `+380` і 9 цифр або порожній рядок; **може повторюватися** |
| `employee_code` | varchar(9) | ні | | код входу і сканування, унікальний і серед вимкнених |
| `role_id` | integer | ні | | FK → `roles.id` |
| `status` | varchar(16) | ні | | `active` або `disabled` |
| `absence` | varchar(16) | ні | `none` | стан зараз: `none` на роботі, `vacation`, `sick`, `unpaid`, `no_show`, `coming` ще прийде, `left` уже пішов |
| `qualification_level` | integer | так | | 1–5 для виконавця; у інших ролей може лишатися зі старого призначення |
| `profession_id` | integer | так | | FK → `professions.id` |
| `section_id` | integer | так | | FK → `sections.id`; у майстрів завжди порожньо |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `employee_code` |
| CHECK `ck_users_status` | `status IN ('active', 'disabled')` |
| CHECK `ck_users_absence` | `none`, `vacation`, `sick`, `unpaid`, `no_show`, `coming`, `left` |
| CHECK `ck_users_qualification_level` | `NULL` або 1…5 |
| FK | `role_id` → `roles.id` |
| FK `fk_users_profession_id` | `profession_id` → `professions.id` |
| FK `fk_users_section_id` | `section_id` → `sections.id` |

Індексів крім PK і унікального коду немає. Формат телефону й діапазон коду (6–9 символів) перевіряє API, не CHECK.

Вимкнена людина лишається в таблиці. Відсутня людина входить у систему; розподіл її на нові кроки не ставить. `absence` вручну не змінюють: сервер ставить його за записами `absences` і графіком, раз на хвилину та після кожної зміни табеля.

### `work_schedules` — графіки роботи

Стартові рядки сіє `0030`: «Основний» (8:00–17:00, діє для всіх) і «Друга зміна» (17:00–20:00).

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні |  | номер |
| `name` | varchar(200) | ні |  | назва |
| `is_default` | boolean | ні | `false` | графік для всіх, кому не призначено іншого |
| `is_active` | boolean | ні | `true` | вимкнений не призначають |
| `created_at` | timestamptz | ні | `now()` |  |
| `updated_at` | timestamptz | ні | `now()` |  |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE INDEX `uq_work_schedules_name` | `lower(name)` |
| UNIQUE INDEX `uq_work_schedules_default` | один рядок з `is_default` |

### `work_schedule_versions` — час графіка з певного дня

Зміна графіка додає рядок, тому минулі дні рахуються за старим часом.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні |  | номер |
| `schedule_id` | integer | ні |  | FK → `work_schedules.id` |
| `valid_from` | date | ні |  | з якого дня діє |
| `start_time` | time | ні |  | початок роботи |
| `end_time` | time | ні |  | кінець роботи |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE `uq_work_schedule_versions_from` | `(schedule_id, valid_from)` |
| CHECK `ck_work_schedule_versions_time` | `start_time < end_time` |

### `work_schedule_breaks` — перерви графіка

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні |  | номер |
| `version_id` | integer | ні |  | FK → `work_schedule_versions.id` |
| `start_time` | time | ні |  | початок перерви |
| `end_time` | time | ні |  | кінець перерви |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| CHECK `ck_work_schedule_breaks_time` | `start_time < end_time` |
| INDEX | `version_id` |

### `user_schedules` — графік людини на дати

Без рядка на цей день людина працює за основним графіком.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні |  | номер |
| `user_id` | integer | ні |  | FK → `users.id` |
| `schedule_id` | integer | ні |  | FK → `work_schedules.id` |
| `date_from` | date | ні |  | перший день |
| `date_to` | date | так |  | останній день; порожньо — без кінця |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| CHECK `ck_user_schedules_dates` | `date_from <= date_to` |
| INDEX `ix_user_schedules_user` | `(user_id, date_from)` |

### `absences` — відсутності

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні |  | номер |
| `user_id` | integer | ні |  | FK → `users.id` |
| `kind` | varchar(16) | ні |  | `no_show` не прийшов, `sick` лікарняний, `vacation` відпустка, `unpaid` власний кошт, `late` запізнення |
| `date_from` | date | ні |  | перший день |
| `date_to` | date | так |  | останній день; порожньо — ще не закрито |
| `time_from` | time | так |  | з котрої людини немає; порожньо — від початку дня |
| `time_to` | time | так |  | до котрої людини немає; порожньо — до кінця дня |
| `note` | varchar(500) | ні | `''` | примітка |
| `created_by` | integer | так |  | FK → `users.id` |
| `created_at` | timestamptz | ні | `now()` |  |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| CHECK `ck_absences_kind` | один із п’яти видів |
| CHECK `ck_absences_dates` | `date_from <= date_to` |
| CHECK `ck_absences_part_day` | години лише в запису на один день |
| CHECK `ck_absences_time` | `time_from < time_to` |
| INDEX `ix_absences_user` | `(user_id, date_from)` |

### `extra_work` — додатковий час

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні |  | номер |
| `user_id` | integer | ні |  | FK → `users.id` |
| `work_date` | date | ні |  | день |
| `start_time` | time | ні |  | початок |
| `end_time` | time | ні |  | кінець |
| `work_note` | varchar(500) | ні | `''` | вид роботи |
| `status` | varchar(16) | ні | `draft` | `draft` чекає погодження, `approved` погоджено й рахується |
| `created_by` | integer | так |  | FK → `users.id` |
| `approved_by` | integer | так |  | FK → `users.id` |
| `approved_at` | timestamptz | так |  | коли погодили |
| `created_at` | timestamptz | ні | `now()` |  |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| CHECK `ck_extra_work_time` | `start_time < end_time` |
| CHECK `ck_extra_work_status` | `draft` або `approved` |
| INDEX `ix_extra_work_date` | `(work_date, user_id)` |

### `operations` — довідник операцій

Стартовий список назв сіє `0007`. Норму і складність з картки операції знято в `0008` / `0009`: вони живуть на кроці маршруту деталі.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `code` | varchar(32) | ні | | унікальний код (`001`, `002` …) |
| `name` | varchar(200) | ні | | назва; унікальності в базі немає |
| `description` | varchar(2000) | ні | `''` | опис |
| `is_active` | boolean | ні | `true` | вимкнену операцію ховають зі списків призначення |
| `group_code` | varchar(16) | ні | `'other'` | група: `turning`, `drilling`, `milling`, `gears`, `grinding`, `cutting`, `welding`, `heat`, `cleaning`, `assembly`, `control`, `other` |
| `created_at` | timestamptz | ні | `now()` | створення |
| `updated_at` | timestamptz | ні | `now()` | остання зміна |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `code` |
| CHECK `ck_operations_group` | `group_code` лише з переліку вище |

Назви груп і правила «група за назвою» — у `api/app/operation_groups.py`. Правила діють лише для нової операції (форма, імпорт); далі групу змінює людина, перейменування її не чіпає.

Зв’язки: операцію призначають людям, ставлять у маршрут деталі й копіюють у крок наряду. Видалення блокують ці три посилання.

### `user_operations` — які операції вміє людина

Зв’язок багато-до-багатьох. Рівня навички на парі більше немає (знято в `0012`).

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `user_id` | integer | ні | FK → `users.id`, CASCADE |
| `operation_id` | integer | ні | FK → `operations.id` |

| Обмеження | Правило |
|---|---|
| PK | `(user_id, operation_id)` |

Окремого індексу на `operation_id` немає: пошук «хто вміє цю операцію» йде по PK, який починається з `user_id`. Призначення роблять людині з роллю виконавця — це правило API.

### `parts` — довідник деталей

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `code` | varchar(64) | ні | | креслярський код; у другого варіанта того самого креслення — `креслення·назва` |
| `name` | varchar(200) | ні | | назва |
| `description` | varchar(2000) | ні | `''` | опис |
| `is_active` | boolean | ні | `true` | вимкнену деталь не змінюють, доки знову не ввімкнуть |
| `created_at` | timestamptz | ні | `now()` | створення |
| `updated_at` | timestamptz | ні | `now()` | остання зміна |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `code` |

Видалення деталі: кроки маршруту зникнуть каскадом; наряд на цю деталь видалення зупинить.

### `part_route_steps` — маршрут деталі

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `id` | identity | ні | номер рядка |
| `part_id` | integer | ні | FK → `parts.id`, CASCADE |
| `step_no` | integer | ні | номер у маршруті: 1, 2, 3… або 10, 20, 30… |
| `operation_id` | integer | ні | FK → `operations.id` |
| `norm_minutes` | numeric(12,4) | ні | норма, хвилини; 0 дозволено |
| `complexity` | integer | так | складність 1–5 або порожньо |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `(part_id, step_no)` — `uq_part_route_steps_part_step` |
| CHECK | `step_no > 0` |
| CHECK | `norm_minutes >= 0` |
| CHECK | `complexity` порожня або 1…5 |
| INDEX | `ix_part_route_steps_operation_id` |

Однакова операція може стояти в маршруті кілька разів: унікальний лише номер кроку.

### `projects` — проєкти

Назва унікальна без урахування регістру й зайвих пробілів. Наряд із новою назвою створює проєкт сам.
Проєкт із нарядами не видаляють, лише закривають; новий наряд знову робить його активним. Дату
готовності не зберігають: її рахує прогноз.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер рядка |
| `name` | varchar(200) | ні | | назва |
| `due_on` | date | так | | строк, до якого треба встигнути |
| `status` | varchar(16) | ні | `active` | `active` — активний, `closed` — закритий |
| `created_at`, `updated_at` | timestamptz | ні | `now()` | створення й остання зміна |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| CHECK `ck_projects_status` | `active`, `closed` |
| UNIQUE INDEX | `uq_projects_name_lower` на `lower(name)` |

### `orders` — наряди (завдання)

Номер береться з `orders_number_seq`: `Н-` і щонайменше 4 цифри. Партія після браку має номер
головного наряду з додатком: `Н-0042/П1` — переробка, `Н-0042/З1` — заміна. Номери кроків у партії
ті самі, що в головному наряді, тому маршрут `/П` може починатися не з першого.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер рядка |
| `number` | varchar(16) | ні | | видимий номер, унікальний |
| `part_id` | integer | ні | | FK → `parts.id` |
| `quantity` | integer | ні | | кількість деталей, `> 0` |
| `planned_on` | date | ні | | планова дата |
| `status` | varchar(16) | ні | | стан наряду |
| `hot` | boolean | ні | `false` | терміновість |
| `project_id` | integer | так | | FK → `projects.id`, проєкт |
| `material` | varchar(200) | ні | `''` | матеріал |
| `last_handoff_step_no` | integer | так | | номер кроку останньої передачі |
| `last_handoff_from` | varchar(200) | так | | прізвище, з кого передали |
| `last_handoff_to` | varchar(200) | так | | прізвище, кому передали |
| `dispatch_note` | varchar(500) | ні | `''` | чому чернетку не запустили; порожньо, якщо причини немає |
| `created_by` | integer | так | | FK → `users.id`, SET NULL |
| `parent_id` | integer | так | | FK → `orders.id`, головний наряд партії |
| `batch_kind` | varchar(16) | так | | `rework` — переробка, `replace` — заміна |
| `created_at` | timestamptz | ні | `now()` | створення |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `number` |
| CHECK | `quantity > 0` |
| CHECK `ck_orders_status` | `draft`, `in_progress`, `paused`, `done`, `cancelled` |
| CHECK `ck_orders_batch` | `parent_id` і `batch_kind` або обидва порожні, або обидва заповнені |
| INDEX | `ix_orders_part_id`, `ix_orders_status`, `ix_orders_parent_id`, `ix_orders_project_id` |

Стани наряду:

| Код | На екрані |
|---|---|
| `draft` | чернетка |
| `in_progress` | у роботі |
| `paused` | призупинено |
| `done` | закрито |
| `cancelled` | скасовано |

Видалення наряду прибирає кроки, їхні призначення, виключення й рядки черги.

### `order_steps` — операції наряду

Маршрут копіюється з `part_route_steps` у момент створення. Подальша правка довідника вже запущені наряди не переписує.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер рядка |
| `order_id` | integer | ні | | FK → `orders.id`, CASCADE |
| `step_no` | integer | ні | | номер кроку в наряді |
| `operation_id` | integer | ні | | FK → `operations.id` |
| `operation_code` | varchar(32) | ні | | знімок коду операції |
| `operation_name` | varchar(200) | ні | | знімок назви операції |
| `norm_minutes` | numeric(12,4) | ні | | норма з маршруту |
| `qty_in` | integer | так | | скільки прийшло на крок |
| `qty_good` | integer | так | | придатні після закриття |
| `qty_scrap` | integer | так | | брак після закриття |
| `scrap_note` | varchar(500) | ні | `''` | причина браку |
| `planned_minutes` | numeric(12,4) | так | | план хвилин на цей крок з урахуванням кількості |
| `assignee_id` | integer | так | | поточний виконавець, FK → `users.id`, SET NULL |
| `status` | varchar(16) | ні | | стан кроку |
| `assigned_at` | timestamptz | так | | коли призначили |
| `started_at` | timestamptz | так | | коли взяли в роботу |
| `clock_started_at` | timestamptz | так | | початок поточного робочого відрізка; порожньо на паузі й поломці |
| `finished_at` | timestamptz | так | | коли закрили |
| `broken` | boolean | ні | `false` | поломка: крок у роботі, закрити не можна |
| `spent_minutes` | integer | ні | `0` | накопичені повні хвилини роботи |
| `spent_seconds` | integer | ні | `0` | залишок секунд 0…59 |
| `finished_by` | integer | так | | хто закрив, FK → `users.id`, SET NULL |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| UNIQUE | `(order_id, step_no)` |
| CHECK | `step_no > 0` |
| CHECK | `norm_minutes >= 0` |
| CHECK | `qty_in` / `qty_good` / `qty_scrap` порожні або `>= 0` |
| CHECK | `status IN ('waiting', 'queued', 'assigned', 'in_progress', 'done', 'skipped')` |
| CHECK | `spent_minutes >= 0` |
| CHECK | `spent_seconds >= 0 AND spent_seconds < 60` |
| INDEX | `order_id`, `assignee_id`, `status`, `operation_id` |

Стани кроку:

| Код | Зміст |
|---|---|
| `waiting` | чекає попередніх кроків |
| `queued` | крок уже відкритий, виконавця ще немає |
| `assigned` | призначено виконавця, ще не взято |
| `in_progress` | у роботі |
| `done` | закрито |
| `skipped` | пропущено (наприклад, після повного браку попереднього кроку) |

Час на картці: `spent_minutes` + `spent_seconds` плюс відрізок від `clock_started_at`, поки годинник іде. Пауза наряду зупиняє годинник і лишає вже накопичене.

Правило «придатні + брак = кількість кроку» і обов’язкова причина браку перевіряє API. База лише не дає від’ємних кількостей.

### `order_step_assignees` — призначений на крок

Таблиця з’явилась як «команда кроку». Зараз застосунок тримає в ній того самого одного виконавця, що в `order_steps.assignee_id`.

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `step_id` | integer | ні | FK → `order_steps.id`, CASCADE |
| `user_id` | integer | ні | FK → `users.id`, CASCADE |

| Обмеження | Правило |
|---|---|
| PK | `(step_id, user_id)` |
| INDEX | `ix_order_step_assignees_user_id` |

Кілька людей на один крок схема дозволяє; поточний код пише не більше одного рядка на крок.

### `order_step_exclusions` — кого зняли передачею

Людина, з якої передали невзятий крок, більше не кандидат на цей самий крок.

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `step_id` | integer | ні | FK → `order_steps.id`, CASCADE |
| `user_id` | integer | ні | FK → `users.id`, CASCADE |

| Обмеження | Правило |
|---|---|
| PK | `(step_id, user_id)` |
| INDEX | `ix_order_step_exclusions_user_id` |

Сім’ї передачі (токарна ↔ токарна ЧПК; фрезерна ↔ фрезерна ЧПК ↔ електроерозія) рахує код `dispatch.py` за назвою операції. Окремої таблиці сімей немає.

### `order_step_stops` — зупинки операцій

Коли розпочату операцію не виконують і чому. `ended_at` порожній, поки зупинка триває; відкрита
зупинка в операції може бути лише одна. Правила — у [work-time.md](work-time.md).

| Колонка | Тип | Зміст |
|---|---|---|
| `id` | `integer` PK | |
| `step_id` | `integer` FK | операція |
| `reason` | `varchar(16)` | `breakdown`, `no_material`, `no_tool`, `drawing`, `other`, `unknown` (причину ще не записано), `pause`, `urgent`, `released` |
| `started_at`, `ended_at` | `timestamptz` | початок і кінець |
| `stopped_by` | `integer` FK, null | хто зупинив |
| `note` | `varchar(200)`, типово `''` | пояснення до причини; для `other` обов’язкове |
| `reason_by` | `integer` FK, null | хто записав причину на сторінці зупинок |
| `reason_at` | `timestamptz`, null | коли записав |

### `order_scraps` — брак і рішення майстра

Один рядок на кожен запис браку. Поки `decided_at` порожній, брак чекає на рішення. Брак, записаний
до ревізії `0033`, рядків тут не має й на рішення не йде: він лишився в `order_steps.qty_scrap`.

| Колонка | Тип | Зміст |
|---|---|---|
| `id` | `integer` PK | |
| `step_id` | `integer` FK | операція, на якій виник брак |
| `qty` | `integer` | скільки, `> 0` |
| `reason` | `varchar(500)` | причина |
| `created_by`, `created_at` | FK, `timestamptz` | хто й коли записав |
| `rework_qty`, `replace_qty`, `writeoff_qty` | `integer`, типово `0` | переробити, замінити, списати |
| `rework_order_id`, `replace_order_id` | FK → `orders.id`, null | створені партії |
| `decided_by`, `decided_at` | FK, `timestamptz`, null | хто й коли вирішив |

CHECK `ck_order_scraps_decision`: без рішення всі три кількості нульові, з рішенням їхня сума дорівнює `qty`.

### `executor_queue_items` — порядок черги виконавця

| Колонка | Тип | Null | Зміст |
|---|---|---|---|
| `user_id` | integer | ні | FK → `users.id`, CASCADE |
| `step_id` | integer | ні | FK → `order_steps.id`, CASCADE |
| `position` | integer | ні | місце в черзі, `>= 0` |

| Обмеження | Правило |
|---|---|
| PK | `(user_id, step_id)` |
| CHECK | `position >= 0` |

Один крок теоретично може стояти в чергах кількох людей; поточне призначення — один виконавець, тож рядок черги зазвичай один на крок.

### `operator_undo` — знімки для скасування дії диспетчера

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер; більший `id` — новіша дія |
| `actor_id` | integer | ні | | хто зробив дію, FK → `users.id`, CASCADE |
| `created_at` | timestamptz | ні | `now()` | час знімка |
| `kind` | varchar(32) | ні | | тип дії |
| `snapshot` | text | ні | | JSON: `before`, після дії ще `after` |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| INDEX | `ix_operator_undo_actor_id` на `(actor_id, id)` |

Коди `kind`, які пише застосунок:

| kind | Дія |
|---|---|
| `create` | створення чернетки |
| `delete` | видалення наряду |
| `launch` | запуск |
| `order` | зміна наряду (пауза, терміновість тощо) |
| `assign` | призначення виконавця |
| `start` | взяття в роботу |
| `finish` | закриття кількостями |
| `quantities` | виправлення кількостей закритого кроку |
| `break` | поломка |
| `repair` | зняття поломки |
| `release` | зняття з роботи |
| `handoff` | передача кроку |
| `queue` | зміна порядку черги |

База ці коди не обмежує CHECK. Скасування дозволене, лише якщо поточний стан ще збігається зі знімком.

### `audit_events` — журнал змін

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `created_at` | timestamptz | ні | `now()` | час події |
| `actor_id` | integer | так | | хто змінив; після видалення людини стає `NULL` |
| `entity_type` | varchar(32) | ні | | тип об’єкта |
| `entity_id` | integer | ні | | номер об’єкта без FK |
| `action` | varchar(16) | ні | | дія |
| `field` | varchar(64) | ні | `''` | яке поле змінили; порожньо при створенні / видаленні |
| `old_value` | varchar(2000) | так | | було |
| `new_value` | varchar(2000) | так | | стало; довше 2000 символів API обрізає |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| INDEX | `ix_audit_events_entity` на `(entity_type, entity_id, created_at)` |

`entity_type` у коді: `user`, `part`, `operation`, `order`, `profession`, `section`, `schedule`.

`action` у записі: `created`, `updated`, `deleted`. Сторінка «Облік» збирає стрічку за 48 годин із цих рядків і з `parts_import_runs`: взяття кроку — `field = started`, закриття — `field = step` або `quantities`.

Поля `field`, які пише застосунок:

| Об’єкт | Поля |
|---|---|
| людина | `surname`, `name`, `patronymic`, `phone`, `profession`, `section`, `led_sections`, `qualification_level`, `status`, `absence`, `schedule`, `extra_work`, `role_id`, `operations` |
| професія, дільниця | `name`, `status` |
| деталь | `code`, `name`, `description`, `status`, `route` |
| операція | `name`, `description`, `group`, `status` |
| наряд | `status`, `hot`, `assignee`, `started`, `step`, `quantities`, `broken`, `released` |

Історію людини відкривають з картки, поки рядок існує. Після видалення подія в журналі лишається, картки вже немає.

Сторінка «Облік» показує журнал за останні 48 годин. Сама таблиця рядки не чистить.

### `parts_import_runs` — успішні застосування імпорту Excel

Пишеться лише після підтвердженого застосування, не після перегляду.

| Колонка | Тип | Null | Типово | Зміст |
|---|---|---|---|---|
| `id` | identity | ні | | номер |
| `created_at` | timestamptz | ні | `now()` | час застосування |
| `actor_id` | integer | так | | хто застосував, SET NULL |
| `filename` | varchar(255) | ні | | ім’я файлу |
| `mode` | varchar(32) | ні | | `all`, `new_only`, `routes_only`, `selected` |
| `reactivate` | boolean | ні | `false` | чи вмикали вимкнені деталі й операції |
| `inserted` | integer | ні | `0` | скільки деталей додано |
| `updated_parts` | integer | ні | `0` | скільки деталей змінено |
| `new_operations` | integer | ні | `0` | скільки нових операцій з’явилося в довіднику |
| `inserted_items` | jsonb | ні | `[]` | деталі, які це застосування додало: `part_id`, `code`, `name` |
| `updated_items` | jsonb | ні | `[]` | деталі, які це застосування змінило: `part_id`, `code`, `name` |

| Обмеження | Правило |
|---|---|
| PK | `id` |
| INDEX | `ix_parts_import_runs_created_at` |

Режим застосування база CHECK не тримає: список режимів живе в `parts_import.py`.

### `alembic_version` — службова

Один рядок, колонка `version_num varchar(32)`, PK. Зараз: `0036_demo_role`. Продукт цю таблицю не читає; її веде Alembic при старті контейнера API.

### `orders_number_seq` — послідовність номерів

Окрема послідовність, не identity колонки `orders.id`. API бере `nextval('orders_number_seq')` і форматує `Н-0001`. Після видалення наряду номер не повертається в пул.

---

## Що перевіряє база, а що лише застосунок

| Правило | Де тримається |
|---|---|
| Унікальний код людини, деталі, операції, номер наряду | UNIQUE у PostgreSQL |
| Допустимі `status` / `absence` / складність / кількості `>= 0` | CHECK |
| Телефон `+380` + 9 цифр, прізвище з великої, код 6–9 символів | API |
| Одна поточна роль; операції призначають виконавцю | API |
| Один виконавець на крок; взяти може лише призначений | API + `assignee_id` / `order_step_assignees` |
| Придатні + брак = кількість; причина браку обов’язкова | API |
| Наступний крок після закриття попереднього | API |
| Відсутності, призначені графіки й додатковий час однієї людини не перетинаються | API |
| Сім’ї передачі операцій | `api/app/dispatch.py` |
| Доступ до таблиць через HTTP | реєстр `api/app/pages.py` і `require_route`; у PostgreSQL окремих ролей застосунку немає |

## Як схема росла

| Ревізія | Що з’явилося |
|---|---|
| `0001` … `0006` | `roles`, `users`, прізвище, телефон, код працівника, відсутність |
| `0007` … `0012` | `operations`, `user_operations`, коди ролей, кваліфікація на людині |
| `0013` | `audit_events` |
| `0014` … `0015` | `parts`, `part_route_steps`, складність на кроці маршруту |
| `0016` … `0021` | `orders`, `order_steps`, чернетка, терміновість, поломка, облік часу |
| `0022` | `parts_import_runs` |
| `0023` … `0025` | призначення кроку, черга, `operator_undo`, виключення передачі |
| `0026` | `orders.dispatch_note` |
| `0027` | списки деталей у `parts_import_runs` |
| `0028` | `professions`, по батькові й професія людини, цехові ролі |
| `0029` | `sections`, `section_masters`, дільниця людини |
| `0030` | табель: графіки, відсутності, додатковий час |
| `0031` | `order_step_stops`: зупинки операцій із причинами |
| `0032` | `order_step_stops`: зупинка без причини, `other`, пояснення, хто й коли записав причину |
| `0033` | `order_scraps`; `orders.parent_id` і `orders.batch_kind` для партій після браку |
| `0034` | `operations.group_code`: група операції, наявні рядки заповнено за назвою |
| `0035` | `projects`; `orders.project_id` замість тексту `orders.project`, назви перенесено |
| `0036` | роль `demo`; таблиці не змінено |

Після нової міграції оновіть цей файл: таблиці, колонки, ключі й діаграми мають збігатися з `alembic upgrade head`.
