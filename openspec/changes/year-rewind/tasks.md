# Tasks

## 1. Ядро

- [x] 1.1 `packages/core/src/rewind.ts`: `buildRewind`, `rewindArchetype`, `rewindYearAt`, `rewindYearAllowed`, `RewindDto`. Проверка: `pnpm --filter @altynka/core exec vitest run test/rewind.test.ts`.

## 2. Сервер

- [x] 2.1 `apps/worker/src/domain/rewind.ts` и `GET /api/rewind/:year`. Проверка: `test/domain/rewind.test.ts`, `test/api/ratings.test.ts`.

## 3. Мини-апп

- [x] 3.1 Экран `screens/Rewind.tsx`, стили `styles/rewind.css`, маршрут и скелет.
- [x] 3.2 `RewindBanner` на главной и в профиле, `startapp=rewind`.
- [x] 3.3 Playwright `tests/ui/rewind.spec.ts`: все карточки на 320 и 390 px, axe, касания, пауза, Escape, пустой год.

## 4. Документация

- [x] 4.1 README («Итоги года»), DESIGN.md (экран итогов).

## 5. Проверки и выкладка

- [x] 5.1 `pnpm test`, `pnpm typecheck`, `pnpm test:ui` зелёные.
- [ ] 5.2 `pnpm release --staging` вместе с соцсетью (PR 71), проверка в тестовом боте.
- [ ] 5.3 После одобрения — мерж в `main` (автодеплой), запись `deployment.md`, архив изменения.
