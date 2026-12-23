# Tasks

## 1. Данные

- [ ] 1.1 Миграция `0031_public_profiles.sql`: `users.profile_visibility`, `users.moderation_hidden`, `communities.public`, `communities.moderation_hidden`, таблицы `follows`, `blocks`, `reports`, `feed_post_people` с индексами; схема в `db/schema.ts`; новые таблицы в `TABLES` в `apps/worker/test/setup.ts`. Проверка: `pnpm test:migrations` (старые строки получают `'groups'` и 0).
- [ ] 1.2 Флаг `PUBLIC_PROFILES_ENABLED` в `wrangler.jsonc` (выключен в проде, включён в staging и тестах), `pnpm --filter @altynka/worker types`. Выключенный флаг: новые маршруты отвечают 404, поведение как сейчас.

## 2. Видимость и публичные страницы

- [ ] 2.1 `domain/visibility.ts`: `canSeeUser`, `canSeeCommunity`, учёт видимости, модерации и блокировок в обе стороны. Тесты на все сочетания.
- [ ] 2.2 `PATCH /api/me` с `profileVisibility`; `PATCH /api/communities/:id` с `public` только для Telegram-администратора группы (403 организатору). Тесты.
- [ ] 2.3 `playerProfile`: режим постороннего — история только открытых команд, без Kaspi, травмы и `username`; закрытый профиль — 404. Тесты в `test/domain/ratings.test.ts`.
- [ ] 2.4 `GET /api/teams/:id`: открытые игроки, «ещё N», последние результаты, посты. Тесты.
- [ ] 2.5 `GET /api/discover?q=`: открытые профили и команды, от двух символов, по 20, без заблокированных. Тесты.

## 3. Подписки и лента

- [ ] 3.1 `packages/core/src/feed.ts`: `people: number[]` в `FeedDraft`; `domain/feed.ts` пишет `feed_post_people` в том же `batch` при каждой публикации и чистит вместе с постом. Тесты core и worker.
- [ ] 3.2 `domain/follows.ts`, `PUT|DELETE /api/follows/:kind/:id`: только открытые цели, не на себя, счётчик подписчиков. Тесты.
- [ ] 3.3 `GET /api/feed?tab=following`: посты подписанных открытых команд и об открытых подписанных игроках, фильтр людей поста и блокировок, страницы по 30. `setFeedReaction` пускает к постам, видимым во вкладке «Подписки». Тесты на сценарии из `specs/follows`.

## 4. Безопасность

- [ ] 4.1 `domain/safety.ts`: блокировки (снимают подписку заблокированного), `PUT|DELETE /api/blocks/:userId`, `GET /api/blocks`. Тесты, включая «в общей группе ничего не меняется».
- [ ] 4.2 `POST /api/reports`: причины, комментарий до 500 символов, 10 в сутки, без дублей. Сообщение `ADMIN_TG_ID` с кнопками; колбэки `rep:<id>:hide|dismiss` в `bot/` с проверкой отправителя; «Скрыть» — `moderation_hidden` или `feed_hidden`. Тесты с `FakeTg`.

## 5. Приватность

- [ ] 5.1 `domain/privacy.ts`: удалять подписки (обе стороны), блокировки (обе стороны), жалобы человека и на него, `profile_visibility = 'groups'`. Тест в `test/domain/privacy.test.ts`.
- [ ] 5.2 `apps/miniapp/public/privacy.html`: кто видит открытый профиль и что именно, подписки, блокировки, жалобы и кто их читает; новая дата редакции.

## 6. Мини-апп

- [ ] 6.1 Макеты (по `DESIGN.md`): настройка «Кто видит мой профиль», «Открытая команда» для администратора, публичная страница игрока и команды, поиск в «Игроках», вкладки ленты, меню «Пожаловаться» / «Заблокировать», список заблокированных. Показать владельцу и ждать «имплементируй».
- [ ] 6.2 Реализация по одобренным макетам: экран `/team/:id` в `App.tsx` на общем `Screen`, ссылки `p<id>` и `t<id>` в разборе `startParam`, DTO в `packages/core/src/api.ts`. Тесты в `apps/miniapp/test/`, Playwright-спеки с фикстурами, новые экраны и листы в `horizontal-scroll.spec.ts`.

## 7. Документация

- [ ] 7.1 README: открытые профили и команды, подписки, блокировки и жалобы; раздел о нескольких группах.

## 8. Проверки и выкладка

- [ ] 8.1 Решение по хранению данных в Казахстане (Open Questions в `design.md`) до включения флага в проде.
- [ ] 8.2 `pnpm test`, `pnpm typecheck`, `pnpm test:migrations`, `pnpm test:ui` зелёные.
- [ ] 8.3 `pnpm release --staging` (миграция 0031 до деплоя Worker), проверка в тестовом боте с включённым флагом; затем `pnpm release` (или пуш в `main`) с выключенным флагом, запись `deployment.md` в папке изменения. Включение флага в проде — отдельным решением владельца.

## Workflow follow-up

- После прод-релиза с включённым флагом заархивировать изменение (`openspec-archive-change`), дельты перенесутся в `openspec/specs/`.
