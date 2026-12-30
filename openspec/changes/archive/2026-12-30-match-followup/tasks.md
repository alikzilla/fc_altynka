# Tasks

## 1. Ядро

- [x] 1.1 `kickoffPassed`, `matchEndsAt` в `packages/core/src/lifecycle.ts`; `awaitingConfirmation` и `levelSet` в DTO.

## 2. Сервер

- [x] 2.1 Миграция `0032_match_followup.sql` и схема.
- [x] 2.2 Запись игроков закрывается временем начала (`events.ts`), организатор добавляет людей до старта, удаление данных выводит из записи.
- [x] 2.3 Взнос после конца слота без начатой встречи; такой матч в прошедших (`eventPhase.ts`).
- [x] 2.4 Крон `match_followup`: напоминание через час, автозакрытие через сутки (`matchFollowup.ts`).
- [x] 2.5 Проверка отметки «я перевёл», сообщение получателю, крон `bill_autoconfirm`.
- [x] 2.6 Поздний выход из основы → личное сообщение создателю матча.
- [x] 2.7 `PATCH /members/:userId` с `level`; стартовый рейтинг от заданного уровня.
- [x] 2.8 Тесты: `test/domain/matchFollowup.test.ts`, `bills.test.ts`, `ratings.test.ts`, `api/members.test.ts`, `api/bills.test.ts`, `bot/paid.test.ts`, `privacy.test.ts`.

## 3. Мини-апп

- [x] 3.1 `MatchParticipation`: после времени начала «Запись закрыта».
- [x] 3.2 `Bill`: «отметил сам», «Пришло», подсказка про 48 часов, взнос без начатой встречи.
- [x] 3.3 `Players`: «Стартовый уровень».

## 4. Документы и выпуск

- [x] 4.1 Политика конфиденциальности, редакция 30 декабря 2026.
- [x] 4.2 Выпуск: миграция 0032 до Worker, `deployment.md`, архив изменения.
