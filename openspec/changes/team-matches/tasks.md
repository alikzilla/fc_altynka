## 1. Ядро и база
- [x] 1.1 `packages/core/src/league.ts`: статусы, Эло с поправкой на разницу мячей, таблица города, DTO.
- [x] 1.2 Миграция `0034_team_matches`: таблица `team_matches`, `events.team_match_id`; схема Drizzle, `TABLES` в тестах.

## 2. Сервер
- [x] 2.1 `domain/teamMatches.ts`: вызов, решение (два матча через `createEvent`), отмена, счёт с подтверждением, крон 72 часа, таблица, рейтинг команды, соперник матча, удаление данных.
- [x] 2.2 `api/teamMatches.ts` за `PUBLIC_PROFILES_ENABLED`; «Активность» `challenge` и сообщения бота.
- [x] 2.3 Тесты API и удаления данных.

## 3. Мини-апп
- [x] 3.1 «Вызвать на матч» и рейтинг на странице команды, экран `/team-matches`, карточка соперника на странице матча, таблица города на «Найти игру».
- [x] 3.2 Меню, `startapp=tm`, «Активность».
- [x] 3.3 Тесты, Playwright, `horizontal-scroll.spec.ts`.

## 4. Выпуск
- [x] 4.1 Политика конфиденциальности, README.
- [x] 4.2 `scripts/staging-seed/find.sql`, `pnpm release --staging`.
