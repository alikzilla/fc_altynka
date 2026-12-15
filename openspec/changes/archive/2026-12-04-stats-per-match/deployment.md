# Статистика: фильтр «За матч» — 4 декабря 2026

По запросу пользователя ветка `claude/epic-curie-h0emcm` слита в `main` (fast-forward) и опубликована в production через `pnpm release`.

## Выпуск

- Адрес: https://fc-altynka.nuspekovalihan.workers.dev
- Исходники: `main` @ `922c1bd`; CI: https://github.com/alikzilla/fc_altynka/actions/runs/47325914134 (зелёный).
- Staging перед продом: `pnpm release --staging` с ветки `claude/epic-curie-h0emcm`, версия `2f5daa14-1783-481c-a123-f32666ada962`.
- Предыдущая версия: `6faa0043-ef91-4a58-8d1a-3534340ccf24`.
- Опубликованная версия: `35ca53c7-c563-435f-8415-2e05e321395f`.
- Миграций нет, бэкап не нужен.
- Откат: `wrangler rollback 6faa0043-ef91-4a58-8d1a-3534340ccf24`.
- Отчёт: `artifacts/deploy/releases/production-2026-12-04T11-38-40-128Z.json`.

## Что вошло

- На странице «Статистика» у голов, пасов и «гол+пас» переключатель «Всего / За матч»: среднее за встречу с двумя знаками.
  Пасы делятся только на встречи, где их записывали (новое поле `assistMeetings` в `GET /api/statistics`); среднее — от 3 встреч.

## Проверки

- Тесты: core 129, miniapp 575, worker 556; `pnpm typecheck`; Playwright `statistics` и `horizontal-scroll` (Chromium).
- `pnpm release`: health ok, вебхук без ошибок. Запущен с `--skip-ci`: в облачной среде нет `gh run list`,
  CI коммита проверен вручную через GitHub API.
