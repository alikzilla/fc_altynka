# Tasks

## 1. Ядро

- [x] 1.1 В `packages/core/src/awards.ts` добавить `mvpBallotSize(candidates)` (`min(3, candidates)`), `validMvpBallot(picks, candidates)` требует бюллетень ровно такого размера из разных игроков (пустой — пропуск — допустим); вопрос MVP «Выбери трёх по порядку». Проверка: `pnpm --filter @altynka/core exec vitest run test/awards.test.ts`.

## 2. Сервер

- [x] 2.1 `submitReview` и `submitReviewAwards` (`apps/worker/src/domain/ratings.ts`) передают число кандидатов (участники с аккаунтом без голосующего). Проверка: worker-тесты: бюллетень из одного игрока при трёх кандидатах — 400, из двух при двух кандидатах — 200, повтор сохранённого старого ответа — 200.

## 3. Мини-апп

- [x] 3.1 `ReviewRater.tsx`: на шаге MVP «Далее» недоступна до полного бюллетеня, подпись «Выбрано N из M»; вопрос при одном или двух кандидатах. Проверка: `apps/miniapp/test/Ratings.test.tsx`, Playwright `player-ratings.spec.ts`, `profile-sheets-height.spec.ts`.

## 4. Документация

- [x] 4.1 README, раздел о наградах: троих выбирать обязательно. Проверка: текст совпадает со спекой `match-awards`.

## 5. Проверки и выкладка

- [x] 5.1 `pnpm test`, `pnpm typecheck`, `pnpm test:ui` зелёные (UI локально — проект chromium; мобильный WebKit проверит CI).
- [x] 5.2 `pnpm release --staging`, проверка в тестовом боте; затем `pnpm release` из `main` с зелёным CI, запись `deployment.md` в папке изменения (стейдж пропущен по просьбе владельца).

## Workflow follow-up

- После прод-релиза заархивировать изменение (`openspec-archive-change`), дельта перенесётся в `openspec/specs/match-awards/spec.md`.
