# Tasks

## 1. Сервер

- [x] 1.1 `POST /api/events/:id/guests` в `apps/worker/src/api/events.ts`: имя 1–24 символа, общий лимит с приглашениями для игрока, организатор без лимита, `409 guest_exists` и `409 guest_limit`. Проверка: `apps/worker/test/api/invites.test.ts`.

## 2. Мини-апп

- [x] 2.1 Лист «Записать гостя» (`screens/AddGuest.tsx`) и пункт «Гостя по имени» в «Кого добавить». Проверка: `apps/miniapp/test/AddGuest.test.tsx`, `apps/miniapp/test/AddMembers.test.tsx`.
- [x] 2.2 Playwright: запись гостя по имени в `tests/ui/invite.spec.ts` (320/390, обе темы, axe), лист в `tests/ui/horizontal-scroll.spec.ts`.

## 3. Документация

- [x] 3.1 README, раздел о гостях.

## 4. Проверки и выкладка

- [x] 4.1 `pnpm test`, `pnpm typecheck` зелёные.
- [ ] 4.2 Слияние в `main` (Workers Builds выкладывает сам), запись `deployment.md` в папке изменения, архив изменения.
