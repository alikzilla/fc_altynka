# Публикация команд группы /all, /signed, /unsigned — 3 декабря 2026

По прямому запросу пользователя опубликована версия из `main` после слияния PR #47. Стейдж пропущен по решению пользователя: изменение затрагивает только новые команды бота, без миграций, а на стейдже остаётся сборка `feat/club-themes`, ожидающая проверки.

- Адрес: https://fc-altynka.nuspekovalihan.workers.dev
- Исходники: `6c21c43` (merge-коммит PR #47).
- Предыдущая версия Worker: `0e387b05-5547-439d-acb9-00c445d39da7`.
- Опубликованная версия: `6faa0043-ef91-4a58-8d1a-3534340ccf24`.
- Миграции: новых нет, бэкап не требовался.
- Публикация через `pnpm release` 2026-12-03 в 09:04 UTC, отчёт скрипта: `artifacts/deploy/releases/production-2026-12-03T09-04-54-001Z.json`.

## Что вошло

- Команды группы для организаторов и администраторов группы: `/all` — упомянуть всех участников, которых знает бот; `/signed` — записавшихся на ближайший матч (основа, затем резерв); `/unsigned` — не записавшихся на ближайший матч, с кнопкой «Иду», без травмированных. Текст после команды попадает в сообщение, по 25 упоминаний в сообщении.
- Меню команд групп обновлено через `pnpm bot:profile --apply`: `matches`, `help`, `all`, `signed`, `unsigned`.
- Тест `a consumed alarm resumes after verified bot reconnection…` переведён на будущую дату: с 1 декабря 2026 он падал на `main`.

## Проверки

- CI на `6c21c43` зелёный: https://github.com/alikzilla/fc_altynka/actions/runs/47070740399 (после перезапуска: `awards.test.ts › the first run after the release crowns every group` превысил 5 с таймаута на раннере, на PR и при повторе прошёл).
- Локально: typecheck прошёл; тесты core 128, miniapp 574, worker 556; коннекторы 34/34.
- `pnpm release`: `GET /api/health` — ok, у вебхука нет ошибок новее деплоя.
- `pnpm check:telegram`: в командах групп `matches`, `help`, `all`, `signed`, `unsigned`.

Синтетические данные в production не создавались. Откат кода: `pnpm --filter @altynka/worker exec wrangler rollback 0e387b05-5547-439d-acb9-00c445d39da7`; меню команд при откате вернуть прежней версией `scripts/bot-profile.mjs`.
