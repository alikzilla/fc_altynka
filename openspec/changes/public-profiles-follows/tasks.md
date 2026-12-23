# Tasks

## 1. Данные

- [x] 1.1 Миграция `0031_public_profiles.sql`: `users.profile_visibility`, `users.moderation_hidden`, `communities.public`, `communities.moderation_hidden`, `feed_posts.people_json`, таблицы `follows`, `blocks`, `reports` с индексами; схема в `db/schema.ts`; новые таблицы в `TABLES` в `apps/worker/test/setup.ts`. Проверка: `pnpm test:migrations` (старые строки получают `'groups'` и 0).
- [x] 1.2 Флаг `PUBLIC_PROFILES_ENABLED` в `wrangler.jsonc` (выключен в проде, включён в staging и тестах), `pnpm --filter @altynka/worker types`. Выключенный флаг: новые маршруты отвечают 404, поведение как сейчас.

## 2. Видимость и публичные страницы

- [x] 2.1 `domain/visibility.ts`: `profileAccess`, `teamAccess`, `profileMatchScope`, учёт видимости, модерации и блокировок в обе стороны. Тесты на все сочетания.
- [x] 2.2 `PATCH /api/me` с `profileVisibility`; `PATCH /api/communities/:id/visibility` с `public` только для Telegram-администратора группы (403 организатору). Тесты.
- [x] 2.3 `playerProfile`: режим постороннего — статистика, награды и история только открытых команд, без Kaspi, травмы и `username`; закрытый профиль — 404. Тесты в `test/api/social.test.ts`.
- [x] 2.4 `GET /api/teams/:id`: открытые игроки, «ещё N», последние результаты, посты. Тесты.
- [x] 2.5 `GET /api/discover?q=`: открытые профили и команды, от двух символов, по 20, без заблокированных. Тесты.

## 3. Подписки и лента

- [x] 3.1 `domain/feed.ts`: `postPeople` собирает людей поста (герой, карточки церемонии, имена из `highlights` по составу, гость — 0) и пишет `feed_posts.people_json` той же вставкой. Тесты `test/domain/postPeople.test.ts`, `test/domain/feed.test.ts`.
- [x] 3.2 `domain/social.ts`, `PUT|DELETE /api/follows/:kind/:id`: только открытые цели, не на себя, счётчик подписчиков. Тесты.
- [x] 3.3 `GET /api/feed?tab=following`: посты подписанных открытых команд и об открытых подписанных игроках, фильтр людей поста и блокировок, первые 30 (`FEED_PAGE`). `setFeedReaction` пускает к постам, видимым во вкладке «Подписки». Тесты на сценарии из `specs/follows`.

## 4. Безопасность

- [x] 4.1 `domain/safety.ts`: блокировки (снимают подписку заблокированного), `PUT|DELETE /api/blocks/:userId`, `GET /api/blocks`. Тесты, включая «в общей группе ничего не меняется».
- [x] 4.2 `POST /api/reports`: причины, комментарий до 500 символов, 10 в сутки, без дублей. Сообщение `ADMIN_TG_ID` с кнопками; колбэки `rep:<id>:h|d|u` (скрыть, отклонить, вернуть) в `bot/private.ts` с проверкой отправителя; «Скрыть» — `moderation_hidden` или `feed_hidden`. Тесты с `FakeTg`.

## 5. Приватность

- [x] 5.1 `domain/privacy.ts`: удалять подписки (обе стороны), блокировки (обе стороны), жалобы человека и на него, `profile_visibility = 'groups'`. Тест в `test/domain/privacy.test.ts`.
- [x] 5.2 `apps/miniapp/public/privacy.html`: кто видит открытый профиль и что именно, подписки, блокировки, жалобы и кто их читает; новая дата редакции.

## 6. Мини-апп

- [x] 6.1 Макеты (по `DESIGN.md`): настройка «Кто видит мой профиль», «Открытая команда» для администратора, публичная страница игрока и команды, поиск в «Игроках», вкладки ленты, меню «Пожаловаться» / «Заблокировать», список заблокированных. Показать владельцу и ждать «имплементируй». Одобрено («хорошо, делай»).
- [x] 6.2 Реализация по одобренным макетам: экран `/team/:id` в `App.tsx` на общем `Screen`, ссылки `p<id>` и `k<id>` в разборе `startParam`, DTO в `packages/core/src/social.ts`, раздел «Соцсеть» в профиле, вкладки ленты, поиск в «Игроках». Тесты `apps/miniapp/test/Social.test.tsx`, соцсеть в `long-world.ts` и `horizontal-scroll.spec.ts`.

- [x] 6.3 Навигация поиска после просмотра на staging: экран `/discover` со входами с главной, из «Игроков», «Подписок» и профиля; подсказки до ввода и «Мои подписки» (`GET /api/discover/suggestions`, `GET /api/follows`); фильтр и запрос в адресе. Тесты worker, мини-аппа и `horizontal-scroll.spec.ts`.

## 7. Документация

- [x] 7.1 README: открытые профили и команды, подписки, блокировки и жалобы; раздел о нескольких группах.

## 8. Проверки и выкладка

- [ ] 8.1 Решение по хранению данных в Казахстане (Open Questions в `design.md`) до включения флага в проде.
- [ ] 8.2 `pnpm test`, `pnpm typecheck`, `pnpm test:migrations`, `pnpm test:ui` зелёные.
- [ ] 8.3 `pnpm release --staging` (миграция 0031 до деплоя Worker), проверка в тестовом боте с включённым флагом; затем `pnpm release` (или пуш в `main`) с выключенным флагом, запись `deployment.md` в папке изменения. Включение флага в проде — отдельным решением владельца.

## Workflow follow-up

- После прод-релиза с включённым флагом заархивировать изменение (`openspec-archive-change`), дельты перенесутся в `openspec/specs/`.
