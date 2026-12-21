---
name: add-api-endpoint
description: >-
  Adds or changes a FastAPI route in MES with Pydantic schemas, require_route
  access, page registry routes, and pytest. Use when adding an API endpoint,
  route, or CRUD handler under api/app.
---

# Додати API endpoint

## Порядок

1. **Схема** — поля в `api/app/schemas.py` (Pydantic). Повідомлення помилок українською.
2. **Модель** — лише якщо змінюється таблиця; тоді спочатку skill `add-migration`.
3. **Обробник** — у `api/app/main.py` або окремому роутері (`operations.py` тощо), підключеному в `main`.
4. **Доступ** — `Depends(require_route("resource.action"))`. Ідентифікатор маршруту стабільний, наприклад `parts.list`.
5. **Реєстр** — додай цей id у `routes` потрібних сторінок у `api/app/pages.py`. Без запису в реєстрі клієнт отримає «Немає доступу.»
6. **Тести** — `api/tests/`: успіх для ролі зі шляхом у реєстрі, 403 для чужої, онови `expected_pages.py` якщо змінилися сторінки/маршрути.
7. **Прогін** — `docker compose run --rm --no-deps --entrypoint pytest -v "./api:/app" -v "./scripts:/scripts:ro" api` (контейнер `db` запущений).

## Шаблон доступу

```python
@router.get("/api/parts", response_model=list[PartOut])
async def list_parts(
    session: AsyncSession = Depends(get_session),
    _: User = Depends(require_route("parts.list")),
) -> list[PartOut]:
    ...
```

## Правила

- Не перевіряй доступ порівнянням `role.name`. Лише `require_route` + `pages.allows` за `role.code`.
- Сховати кнопку в UI недостатньо — без маршруту в реєстрі ендпоінт має відмовляти.
- Один ресурс — узгоджені id: `parts.list`, `parts.create`, `parts.update`, `parts.delete`.
