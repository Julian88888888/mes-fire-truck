---
name: add-shadcn-component
description: >-
  Adds a shadcn/ui primitive to the MES web app via CLI. Use when a page needs
  a missing UI component such as input, dialog, select, table, or tabs.
---

# Додати shadcn-компонент

## Порядок

1. Перевір, чи немає файлу в `web/src/components/ui/`.
2. Якщо немає `web/components.json` — спочатку з каталогу `web`:

   ```bash
   npx shadcn@latest init
   ```

   Tailwind v4, CSS `src/index.css`, base color neutral, CSS variables.

3. Додай примітив **лише CLI** з каталогу `web`, не копіюй з пам’яті.
   Якщо в Cursor увімкнений MCP `shadcn` (`.cursor/mcp.json`, `--cwd web`) —
   можна шукати й ставити через інструменти MCP; інакше:

   ```bash
   cd web
   npx shadcn@latest add input label card table
   ```

   Реєстр за замовчуванням — `@shadcn` (вбудований). Додаткові — у
   `web/components.json` → `registries`.

4. Імпортуй так:

   ```tsx
   import { Button } from "@/components/ui/button"
   import { Input } from "@/components/ui/input"
   ```

5. Класи зливай через `cn` з `@/lib/utils`. Іконки — `lucide-react`.
6. Відступи й сітку сторінки лишай на Tailwind; інтерактив — примітиви shadcn.
7. Не підключай іншу UI-бібліотеку.

## Уже є

`button`, `input`, `label`, `card`, `table`, `dialog`, `select`, `checkbox`,
`badge`, `textarea`, `sonner`, `tabs`, `dropdown-menu`, `skeleton`, `field`,
`separator`, `form`, `data-table`, `sidebar`, `sheet`, `avatar`, `breadcrumb`,
`tooltip`, `scroll-area`, `popover`, `command`, `input-group`, `pagination`.

## Заборонено

Сирий `<button>`, `<input className="h-10 rounded-md border …">`, самописні діалоги замість `Dialog`, коли примітив уже можна додати CLI.
