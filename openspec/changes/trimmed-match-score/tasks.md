# Tasks

## 1. Ядро

- [x] 1.1 `packages/core/src/ratings.ts`: `trimmedMatchScore(total, votes, min, max)` и `matchScoreOf(scores)` — среднее без одной самой низкой и одной самой высокой оценки, при меньше чем трёх оценках обычное среднее. Проверка: `pnpm --filter @altynka/core exec vitest run test/ratings.test.ts`.

## 2. Сервер

- [x] 2.1 Миграция `0030_trimmed_match_scores.sql`: `min_score`, `max_score` в `match_scores`, заполнение по `player_votes`, новый триггер. Проверка: `pnpm test:migrations`.
- [x] 2.2 `matchScoreSql` в `apps/worker/src/domain/matchScore.ts`; все чтения оценки за матч (`ratings.ts`, `awards.ts`, `feed.ts`, `playerStatistics.ts`) идут через него. Проверка: `apps/worker/test/domain/matchScores.test.ts`.

## 3. Документация

- [x] 3.1 README, раздел «Игровые рейтинги»: как считается оценка за матч. Проверка: текст совпадает со спекой `player-ratings`.

## 4. Проверки и выкладка

- [x] 4.1 `pnpm test`, `pnpm typecheck`, `pnpm test:migrations` зелёные.
- [ ] 4.2 `pnpm release --staging` (миграция 0030 до деплоя Worker), проверка в тестовом боте; затем `pnpm release` из `main` с зелёным CI, запись `deployment.md` в папке изменения.

## Workflow follow-up

- После прод-релиза заархивировать изменение (`openspec-archive-change`), дельта перенесётся в `openspec/specs/player-ratings/spec.md`.
