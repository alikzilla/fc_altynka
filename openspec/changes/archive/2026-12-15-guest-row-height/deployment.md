# Публикация: строка друга в списке матча — 15 декабря 2026

По прямому запросу пользователя опубликована версия из `main` после слияния PR #52.

- Адрес: https://fc-altynka.nuspekovalihan.workers.dev
- Исходники: `7ab787e` (merge-коммит PR #52, изменение в `d990258`).
- Предыдущая версия Worker: `a7cc80fb-f768-41f3-b083-3e3ace05b956`.
- Опубликованная версия: `88ef3ac3-26d4-4e13-9b91-b10e601fcd2a`.
- Миграции: новых нет, бэкап не требовался.
- Стейдж: `pnpm release --staging` с ветки `claude/festive-davinci-ib8qfm` @ `d990258`, версия `79dc57db-7651-430a-b37c-e2b6c0640c96`, health ok.
- Публикация через `pnpm release` 2026-12-15 в 13:17 UTC, отчёт скрипта: `artifacts/deploy/releases/production-2026-12-15T13-17-23-043Z.json`.

## Что вошло

В списке участников матча строка друга с подписью «(друг: …)» была выше остальных (71 px вместо 60 px): кнопка с именем игрока держала собственную высоту 44 px, и подпись уходила под неё с большим зазором. Нажимается вся строка (через `::after`), поэтому у кнопки имени в строке игрока убраны `min-height` и вертикальные отступы, а подписи задан `line-height: 1.4`. Изменён только `apps/miniapp/src/styles/match.css`.

## Проверки

- CI на `7ab787e` зелёный («Типы и тесты», Playwright): https://github.com/alikzilla/fc_altynka/actions/runs/49547361465
- Высота строк замерена в Playwright для строки с меню действий и строки со ссылкой на профиль: было 71 px, стало 60 px.
- Локально в Chromium: `inputs`, `horizontal-scroll`, `match-ux`, `match-page-redesign`, `player-ratings` — 53/53.
- `pnpm release`: `GET /api/health` — ok. Состояние вебхука скрипт не проверял: в окружении релиза не было `apps/worker/.webhook.env` с токеном бота.

Синтетические данные в production не создавались. Откат кода: `pnpm --filter @altynka/worker exec wrangler rollback a7cc80fb-f768-41f3-b083-3e3ace05b956`.
