---
name: add-page
description: >-
  Adds a role page to MES via the pages registry, React component map, expected
  pages tests, and Vitest. Use when adding a new screen or second page for a role.
---

# Додати сторінку

## Порядок

1. **Тест спочатку** — опиши шлях, title і видиму поведінку в `web/src/App.test.tsx` (і API `expected_pages.py`, якщо змінюється логін/список сторінок).
2. **Реєстр** — рядок у `PAGES` у `api/app/pages.py`:

   ```python
   Page("admin", "parts", "/parts", "Деталі", frozenset({"parts.list", "parts.create"}))
   ```

   `role` — `code` ролі (`admin` / `manager` / `technologist` / `executor`), не назва з екрана.

3. **Маршрути API** — кожен id у `routes` має мати `require_route` на бекенді. Немає маршруту → «Немає доступу.» Сховати кнопку недостатньо.
4. **Компонент** — `web/src/pages/<id>.tsx` з `PageProps`. Написи українською, UI з shadcn.
5. **Мапа** — додай id у `pageComponents` у `web/src/pages/index.ts`.
6. **Домашній екран** — якщо картка була «Ще не підключено», додай `to: "/path"` у `home.tsx`.
7. **Очікування API** — онови `api/tests/expected_pages.py` під новий набір шляхів.
8. **Друга сторінка тієї ж ролі** — React Router уже є; тест, який вимагав рівно одну сторінку, заміни перевіркою обох шляхів.
9. **Прогін** — `npm test` у `web` і pytest для API.

## Правила

- Не порівнюй `role.name` у `App.tsx` чи auth — лише id сторінки з реєстру і `role.code` на сервері.
- Вміст сторінки — окрема задача; каркас реєстру під вміст не переписуй.
- Нова роль: рядок у `roles` (міграція) + запис реєстру + той самий id у мапі. Людей не перепризначай.
- Роль без запису в реєстрі: вхід працює, сторінок немає.
