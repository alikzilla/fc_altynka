# Гости по ссылке — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** игрок приглашает друга одноразовой ссылкой на матч (место держится 10 минут), друг проходит матч своим профилем без вступления в группу, после матча просится в группу, организатор решает, бот добавляет.

**Architecture:** приглашение — строка `signups` с `invite_token` и `invite_expires_at`; принятие переписывает её на профиль гостя. Истечение фиксирует в базе EventSync (будильник на срок) и cron `*/5`. Гость матча проходит `scopeCommunity` третьим путём с белым списком маршрутов. Заявки в группу — таблица `join_requests`, обновления `chat_join_request`/`chat_member` от Telegram и задачи организатора в «Задачах».

**Tech Stack:** Cloudflare Workers + D1 (Drizzle), Durable Object EventSync, Hono + zod, grammY 1.46 (`savePreparedInlineMessage`, `createChatInviteLink`, `approve/declineChatJoinRequest`), React 19 + TanStack Query, vitest (workers pool, happy-dom), Playwright.

**Spec:** `openspec/changes/guest-invites/design.md`, `specs/{signups,guest-access,groups,bills,privacy}/spec.md`; макеты — canvas «Гости по ссылке и запись участника — макеты» (`InviteSheet`, `ShareMessage`, `RosterMarks`, `PendingActions`, `InviteAccept`, `InviteExpired`, `GuestMatchA`, `JoinStates`, `RequestTaskA`).

## Global Constraints

- Тексты на русском, дословно из дизайна и макетов: «Друга по ссылке», «Привести друга», «Пригласить», «Держим место 10 минут», «Пошли играть», «Иду», «ждём ответа», «Отправить ссылку ещё раз», «Убрать», «Приглашение истекло», «Ты уже записан», «Присылать напоминания об этом матче», «Понравилось? Хочу в группу», «Хочу в группу», «Заявка отправлена», «Тебя приняли», «Заявку отклонили», «Группа пока не принимает заявки», «Заявка в группу», «Отклонить», «Принять», «Тебя приняли в <группа>», «Открыть команду».
- `INVITE_TTL_MS = 10 * 60_000` в `packages/core/src/queue.ts`; `MAX_GUESTS_PER_PLAYER = 3` считает все строки `invited_by = X AND left_at IS NULL` (ждущие, принятые, старые по имени).
- Миграция `0029_guest_invites.sql` после `0028`; применяется на remote D1 до деплоя Worker. Новая таблица `join_requests` — в `TABLES` (`apps/worker/test/setup.ts`).
- Токен: 16 байт `crypto.getRandomValues`, base64url без `=` (22 символа); start param `i<token>`.
- Новые персональные данные → `privacy.html` (дата редакции) и `deleteMyData` с тестом.
- `allowed_updates` в `apps/worker/scripts/set-webhook.sh` дополняется `chat_join_request`; вебхук переустанавливается при релизе.
- Выкладка (staging и прод), push и merge — только с согласия пользователя.

## Review Focus

- Два человека одновременно открывают одну ссылку → место получает один, второй видит «Приглашение уже принято» (`invite_used`). Тест в Task 2.
- Ссылку открывают после срока, но до будильника → `invite_expired`, приглашение тут же снимается, резерв продвигается с уведомлением. Тест в Task 2.
- Гость пробует любой маршрут матча вне белого списка (`PUT /events/:id/teams`, `GET /events/:id/members`, другой матч группы) → 404. Тест в Task 4.
- Заявку по ссылке группы подаёт незнакомый человек → бот её не трогает, задачи нет. Тест в Task 5.
- Организатор нажимает «Принять», а заявку уже приняли в Telegram (`HIDE_REQUESTER_MISSING`) → заявка `approved`, если человек в группе, иначе `cancelled`; ошибки нет. Тест в Task 5.

---

### Task 1: Данные

**Files:**
- Create: `apps/worker/migrations/0029_guest_invites.sql`; Modify: `apps/worker/migrations/meta/_journal.json` (idx 29, tag `0029_guest_invites`)
- Modify: `apps/worker/src/db/schema.ts`, `apps/worker/test/setup.ts` (`TABLES`), `packages/core/src/queue.ts` (`INVITE_TTL_MS`)
- Test: `apps/worker/test/domain/events.test.ts` (схема видна через домен в Task 2; здесь — `pnpm --filter @altynka/worker exec vitest run test/domain/events.test.ts` зелёный после миграции)

**Interfaces — Produces:** `signups.inviteToken: text('invite_token')`, `signups.inviteExpiresAt: integer('invite_expires_at')`; `communities.joinLink: text('join_link')`, `communities.canInvite: integer('can_invite', { mode: 'boolean' }).notNull().default(false)`; таблица `joinRequests` (`id`, `communityId`, `userId`, `eventId`, `status: 'opened'|'pending'|'approved'|'declined'|'cancelled'`, `createdAt`, `requestedAt`, `decidedBy`, `decidedAt`), тип `JoinRequestRow`.

- [x] **Step 1:** SQL: два `ALTER TABLE signups ADD`, `CREATE UNIQUE INDEX signups_invite_token ON signups(invite_token) WHERE invite_token IS NOT NULL`, два `ALTER TABLE communities ADD`, `CREATE TABLE join_requests` с внешними ключами и `CREATE UNIQUE INDEX join_requests_open ON join_requests(community_id, user_id) WHERE status IN ('opened','pending')`.
- [x] **Step 2:** schema.ts, journal, `TABLES`, `INVITE_TTL_MS` (экспорт из core).
- [x] **Step 3:** `pnpm --filter @altynka/worker exec vitest run test/domain/events.test.ts` и `pnpm test:migrations`. Expected: PASS.
- [x] **Step 4:** Commit «Гости по ссылке: данные».

### Task 2: Домен приглашений

**Files:**
- Create: `apps/worker/src/domain/invites.ts`; Modify: `apps/worker/src/domain/events.ts` (лимит считает все строки пригласившего; `insertGuest` → общий помощник; `addGuest` удаляется), `apps/worker/src/sync/EventSync.ts` (истечение в будильнике, срок в дедлайнах), `apps/worker/src/index.ts` (cron `invite_expiry`)
- Test: `apps/worker/test/domain/invites.test.ts`, `apps/worker/test/sync/EventSync.test.ts`

**Interfaces — Produces:**
- `createInvite(d: Deps, eventId: number, inviterId: number, name: string, o: { unlimited: boolean }): Promise<{ kind: 'main' | 'reserve'; position: number; signupId: number; token: string; expiresAt: number } | { kind: 'closed' | 'not_found' | 'guest_limit' }>` — под `guardRosterMutation`; `sync.request(eventId, { parts: ['event'] })`.
- `claimInvite(d: Deps, token: string, userId: number): Promise<{ kind: 'ok'; eventId: number } | { kind: 'invite_expired' | 'invite_used' | 'own_invite' | 'already_signed_up' | 'not_found'; eventId?: number }>` — один `UPDATE … WHERE invite_token = ? AND user_id IS NULL AND left_at IS NULL AND invite_expires_at > now`; после — `guest_name = NULL`, токен и срок `NULL`; `already_signed_up` не тратит приглашение; просроченное снимается сразу (`expireInvites`).
- `invitePreview(db: Db, token: string, now: number): Promise<InvitePreviewDto | null>` (DTO в core: `{ eventId, date, startTime, place, communityTitle, inviterName, expiresAt, state: 'open' | 'expired' | 'used' }`).
- `expireInvites(d: Deps, eventId: number): Promise<Notice[] | null>` — ставит `left_at = invite_expires_at` строкам с `invite_token IS NOT NULL AND left_at IS NULL AND invite_expires_at <= now`; возвращает `movesNotices(до, после)` или `null`, если снимать нечего. Сам `sync` не зовёт.
- `nextInviteExpiry(db: Db, eventId: number): Promise<number | null>`; `expireDueInvites(d: Deps): Promise<number>` (cron: по каждому матчу `expireInvites` + `d.sync.request(id, { parts: ['event'], notices })`).

- [x] **Step 1: тесты** `test/domain/invites.test.ts`:
  - `an invite takes a place right away and the friend claims it under their profile` — `createInvite` → строка с токеном в основе; `claimInvite(token, friend)` → `ok`, строка `user_id = friend`, `guest_name/invite_token/invite_expires_at = null`, `invited_by = inviter`.
  - `a second claim of the same link gets invite_used` (два `claimInvite` подряд разными людьми).
  - `the inviter opening their own link gets own_invite; an already signed up person keeps the invite unused`.
  - `an invite expires after ten minutes and the reserve moves up` — `limit` 2, 2 в основе (одна — приглашение), 1 в резерве; `now += INVITE_TTL_MS`; `expireInvites` → `[{ kind: 'promoted', signupIds: [reserveId] }]`, строка приглашения `left_at = expiresAt`; повторный вызов → `null`.
  - `claiming after the deadline expires the invite at once` → `invite_expired`, строка снята, `FakeSync` получил `promoted`.
  - `a player invites at most three friends, an organizer more` — 4-е → `guest_limit`; старые гости по имени считаются; `unlimited` — без лимита.
- [x] **Step 2:** запустить, Expected: FAIL (нет модуля).
- [x] **Step 3:** реализовать `invites.ts`; лимит в `events.ts` — один `INSERT … SELECT … WHERE (SELECT count(*) … invited_by = X AND left_at IS NULL) < max`; удалить `addGuest`/`addGuestUnsafe` и их тесты.
- [x] **Step 4: тест** в `test/sync/EventSync.test.ts`: `an unclaimed invite is released by the alarm and the promoted player gets a message` — приглашение, двигаем часы, `runDurableObjectAlarm` → строка снята, личное «в основе» резервисту; после создания приглашения у DO стоит будильник не позже срока.
- [x] **Step 5:** EventSync: после `ensureGameReview` — `expireInvites`; при непустом результате `dirty.add('event')` и уведомления в `pending`; в дедлайны — `nextInviteExpiry`. Cron: задача `invite_expiry` → `expireDueInvites`.
- [x] **Step 6:** `pnpm --filter @altynka/worker exec vitest run test/domain test/sync`. Expected: PASS.
- [x] **Step 7:** Commit «Гости по ссылке: домен приглашений».

### Task 3: API приглашений и сообщение «Пошли играть»

**Files:**
- Modify: `apps/worker/src/telegram/client.ts` + `test/fakes/fakeTg.ts` (`prepareShare`), `apps/worker/src/api/events.ts` (маршруты), `apps/worker/src/api/routes.ts` (`/signups/:id/invite-message` под `scopeCommunity(groupOf.signup)`), `apps/worker/src/domain/eventView.ts` (поля DTO), `apps/worker/src/render/eventMessage.ts` («ждём ответа»), `packages/core/src/api.ts`
- Create: `apps/worker/src/render/invite.ts` (текст «Пошли играть»)
- Test: `apps/worker/test/api/invites.test.ts`, `apps/worker/test/render/invite.test.ts`, `apps/worker/test/render/eventMessage.test.ts`

**Interfaces:**
- Consumes: Task 2.
- Produces: `TgClient.prepareShare(userId: number, o: { html: string; button: { text: string; url: string } }): Promise<string>` (id подготовленного сообщения; `savePreparedInlineMessage` с `InlineQueryResultArticle`, `allow_user_chats/allow_group_chats: true`).
- `POST /events/:id/invites {name: 1–24}` → `InviteCreatedDto { kind, position, signupId, link, text, expiresAt, preparedMessageId: string | null }` (`409 guest_limit | closed`); `POST /signups/:id/invite-message` → `{ link, text, preparedMessageId }` (пригласивший или организатор; `409 invite_expired`); `GET /invites/:token` → `InvitePreviewDto` (без группы; `404` если нет); `POST /invites/:token/claim {notify: boolean}` → `{ eventId }` или `409 {error}`; при `notify` и `pmAvailable` ставит `notificationsEnabled = true`. `POST /events/:id/guests` удалён.
- `SignupDto.invite?: { expiresAt: number }` для ждущего; `guestOfName`/`invitedByUserId` заполняются и для принятого гостя (`invited_by` при `user_id`).
- `renderInvite(v: { inviterName, communityTitle, date, startTime, place }): string` — «<b>Пошли играть</b>», «<Имя> зовёт тебя на матч <группа>», «<день>, <время> · <поле>», «Место держим 10 минут»; кнопка «Иду» → `miniAppLink(env, 'i' + token)`.

- [x] **Step 1: тесты** `test/api/invites.test.ts`: `a player invites a friend, the friend previews and claims the link` (POST → 200 с `link` на `startapp=i…` и `preparedMessageId`; `GET /invites/:token` чужим профилем без группы → `state: 'open'`, `inviterName`; claim → `{eventId}`; `GET /events/:id` у игрока показывает гостя с `guestOfName: 'Игрок'`); `the old guest route is gone` (`POST /events/:id/guests` → 404); `resending a pending invite prepares a new message with the same link`; `claim with notify turns notifications on`. `test/render/invite.test.ts` — точный HTML. `eventMessage.test.ts` — ждущая строка «Имя · ждём ответа».
- [x] **Step 2:** FAIL. **Step 3:** реализовать. Если `prepareShare` бросает — `preparedMessageId: null` (мини-апп откроет `t.me/share/url`).
- [x] **Step 4:** `pnpm --filter @altynka/worker exec vitest run test/api test/render` и `pnpm typecheck`. Expected: PASS.
- [x] **Step 5:** Commit «Гости по ссылке: API приглашений».

### Task 4: Доступ гостя матча

**Files:**
- Modify: `apps/worker/src/auth/middleware.ts` (`scopeCommunity(resolve, denied, debtor?, guest?)`, переменная `guest?: boolean`), `apps/worker/src/api/routes.ts` (`matchGuest` для `/events/:id/*`), `apps/worker/src/domain/eventView.ts` (`viewer.guest`), `apps/worker/src/api/members.ts` (`/me` → `guestMatches`), `apps/worker/src/sync/personal.ts` (`user()`), `packages/core/src/api.ts`
- Create: `apps/worker/src/domain/guests.ts` (`isMatchGuest`, `guestMatches`)
- Test: `apps/worker/test/api/guestAccess.test.ts`, `apps/worker/test/sync/personal.test.ts`

**Interfaces — Produces:**
- `isMatchGuest(db: Db, eventId: number, userId: number): Promise<boolean>` — нет активного членства в группе матча и есть строка `signups` (`user_id = он`, `invited_by IS NOT NULL`) или `match_participants`.
- Белый список гостя (`GUEST_ROUTES`): `GET /events/:id`, `GET /events/:id/games`, `GET /events/:id/review`, `POST /events/:id/leave`, `POST /events/:id/review`, `POST /events/:id/review/awards`, `POST /events/:id/join-request`. Остальное — 404.
- `EventDetailDto.guest?: GuestViewDto` = `{ joinRequest: 'none' | 'opened' | 'pending' | 'approved' | 'declined'; canInvite: boolean }` (только у гостя).
- `MeDto.guestMatches?: { eventId: number; date: string; startTime: string | null; status: EventStatus; community: CommunityDto }[]` — предстоящие и за последние 14 дней.

- [x] **Step 1: тесты** `guestAccess.test.ts`: `a guest sees their match and nothing else of the group` (гость без членства: `GET /events/:id` 200 с `guest.joinRequest: 'none'`; `GET /events/:other` 404; `PUT /events/:id/teams` 404; `GET /events/:id/members` 404; `GET /members?communityId=` 403); `a guest can leave and their place goes to the reserve`; `/me lists guest matches for a person without groups`; `an outsider with a forwarded button still gets 404`. `personal.test.ts`: `a match guest with notifications on gets a promotion message`.
- [x] **Step 2:** FAIL. **Step 3:** реализовать; роль гостя `player`, `community` — группа матча.
- [x] **Step 4:** `pnpm --filter @altynka/worker exec vitest run test/api test/sync`. Expected: PASS.
- [x] **Step 5:** Commit «Гости по ссылке: доступ гостя».

### Task 5: Заявка в группу

**Files:**
- Create: `apps/worker/src/domain/joinRequests.ts`, `apps/worker/src/render/joinRequest.ts`
- Modify: `apps/worker/src/telegram/client.ts` + `fakeTg.ts` (`createJoinLink`, `approveJoinRequest`, `declineJoinRequest`), `apps/worker/src/bot/bot.ts` (`chat_join_request`, `chat_member` создаёт членство, `/bind` и `my_chat_member` пишут `can_invite`), `apps/worker/src/api/events.ts` (`POST /events/:id/join-request`), новый `apps/worker/src/api/joinRequests.ts` (`POST /join-requests/:id/approve|decline`, `scopeCommunity` по группе заявки + `requireRole('organizer')`), `apps/worker/src/api/notifications.ts` (задача `join_request`), `apps/worker/scripts/set-webhook.sh`, `packages/core/src/api.ts`
- Test: `apps/worker/test/domain/joinRequests.test.ts`, `apps/worker/test/bot/joinRequests.test.ts`, `apps/worker/test/api/joinRequests.test.ts`

**Interfaces — Produces:**
- `openJoinRequest(d: Deps, tg: TgClient, eventId: number, userId: number): Promise<{ kind: 'ok'; link: string } | { kind: 'no_rights' | 'not_started' | 'exists' }>` — ссылка `createChatInviteLink(chat, { creates_join_request: true, name: 'Гости ФК Алтынка' })` хранится в `communities.join_link`; строка `opened`.
- `receiveJoinRequest(d: Deps, tg: TgClient, env, chatId: number, tgUser): Promise<boolean>` — `pending` для известного гостя матча группы или строки `opened`; иначе `false`. Личное «<Имя> хочет в <группа>» с кнопкой «Открыть заявку» (`miniAppLink(env, 'payments')`) организаторам и администраторам с `pmAvailable` и `notificationsEnabled`.
- `decideJoinRequest(d: Deps, tg: TgClient, env, id: number, actorId: number, approve: boolean): Promise<'ok' | 'not_found' | 'decided'>` — «Принять»: `approveJoinRequest` → `ensureMembership(db, c, user, now)` → `approved` → личное «Тебя приняли в <группа>» с «Открыть команду» (`c<id>_matches`); `TgRejected` → членство по `memberStatus`: в группе — `approved`, нет — `cancelled`. «Отклонить»: `declineJoinRequest` → `declined`, без сообщения.
- `NotificationTaskDto` + `{ kind: 'join_request'; id: string; requestId: number; userId: number; name: string; photoUrl: string | null; community: CommunityDto }`.

- [x] **Step 1: тесты**: домен — `a guest opens a request after kickoff only`, `no rights → no_rights`; бот — `chat_join_request from a known guest becomes pending and organizers get a message`, `a stranger's request is left alone`, `chat_member for a known user creates the membership and closes the pending request`, `/bind warns when the bot cannot add members`; API — `an organizer approves: Telegram approves, membership exists, guest gets a message`, `decline sends nothing`, `a player cannot decide (403)`, `already handled in Telegram → approved or cancelled by membership`, `/notifications shows the join request to organizers only`.
- [x] **Step 2:** FAIL. **Step 3:** реализовать; `allowed_updates` += `chat_join_request`.
- [x] **Step 4:** `pnpm --filter @altynka/worker exec vitest run` целиком. Expected: PASS.
- [x] **Step 5:** Commit «Гости по ссылке: заявка в группу».

### Task 6: Мини-апп — приглашение

**Files:**
- Create: `apps/miniapp/src/screens/InviteFriend.tsx` (`InviteSheet`, `PendingInviteSheet`), `apps/miniapp/src/screens/InviteAccept.tsx` (`/invite/:token`)
- Modify: `apps/miniapp/src/screens/AddMembers.tsx` («Друга» → «Друга по ссылке»), `EventList.tsx` (ждущая строка, шторка действий), `src/lib/tg.ts` (`shareMessage(id): Promise<boolean>`), `src/lib/startParam.ts` (`i<token>` → `/invite/<token>`), `App.tsx` (маршрут), стили в `src/styles/match.css`
- Delete: `apps/miniapp/src/screens/AddGuest.tsx` и его тесты
- Test: `apps/miniapp/test/InviteFriend.test.tsx`, `apps/miniapp/test/InviteAccept.test.tsx`, `apps/miniapp/test/startParam.test.ts`, `tests/ui/invite.spec.ts`; правка `tests/ui/{edge-back,inputs,horizontal-scroll}.spec.ts` под «Друга по ссылке»

- [x] **Step 1: тесты**: `«Пригласить» creates the invite and opens Telegram's chat picker` (`shareMessage` с `preparedMessageId`; без него — `shareLink(link, text)`); `the fourth friend is refused with the reason`; `a pending invite shows «ждём ответа, N мин» and offers resend and remove to the inviter`; `the invite screen shows the match and «Иду» claims it` (переключатель напоминаний включён, при включённом — `requestWriteAccess`, `notify: true`, переход на `/event/:id`); `an expired link says «Приглашение истекло»`; `i<token>` → `/invite/<token>`.
- [x] **Step 2:** FAIL. **Step 3:** реализовать по макетам `InviteSheet`, `RosterMarks`, `PendingActions`, `InviteAccept`, `InviteExpired`.
- [x] **Step 4:** `pnpm --filter @altynka/miniapp exec vitest run`; `pnpm build && pnpm exec playwright test tests/ui/invite.spec.ts tests/ui/horizontal-scroll.spec.ts tests/ui/edge-back.spec.ts tests/ui/inputs.spec.ts --project=chromium` (320/390, тёмная/светлая, axe). Expected: PASS.
- [x] **Step 5:** Commit «Гости по ссылке: мини-апп, приглашение».

### Task 7: Мини-апп — гость матча и заявки

**Files:**
- Create: `apps/miniapp/src/components/GuestJoinCard.tsx`
- Modify: `apps/miniapp/src/screens/Event.tsx` (карточка над вкладками, без «Добавить» и меню у гостя), `EventList.tsx` (без ссылок на профили у гостя), `Home.tsx` (список «Ты гость» из `me.guestMatches` вместо пустого состояния), `Notifications.tsx` (`join_request`: тег группы, фото, имя, «Отклонить» / «Принять»)
- Test: `apps/miniapp/test/GuestJoinCard.test.tsx`, `apps/miniapp/test/Notifications.test.tsx`, `tests/ui/guest-match.spec.ts`

- [x] **Step 1: тесты**: `before kickoff the guest sees no join card; after — «Хочу в группу» opens the group link` (`openTelegramLink`); состояния `pending` «Заявка отправлена», `approved` «Тебя приняли», `declined` «Заявку отклонили», `canInvite: false` «Группа пока не принимает заявки»; `a person without groups sees their guest matches on Home`; `an organizer approves a join request from Tasks` (`POST /api/join-requests/:id/approve`, задача исчезает).
- [x] **Step 2:** FAIL. **Step 3:** реализовать по макетам `GuestMatchA`, `JoinStates`, `RequestTaskA`.
- [x] **Step 4:** `pnpm --filter @altynka/miniapp exec vitest run`; `pnpm build && pnpm exec playwright test tests/ui/guest-match.spec.ts --project=chromium`. Expected: PASS.
- [x] **Step 5:** Commit «Гости по ссылке: мини-апп, гость и заявки».

### Task 8: Конфиденциальность, документы, проверки

**Files:**
- Modify: `apps/worker/src/domain/privacy.ts` (ждущие приглашения человека — выход с продвижением резерва; `join_requests` человека удаляются; `decided_by` → NULL), `apps/miniapp/public/privacy.html` (гость матча, заявки, кто кого пригласил; дата редакции), `README.md` (гости по ссылке, 10 минут, гость матча, заявки, право бота «Добавлять участников», `chat_join_request`)
- Test: `apps/worker/test/domain/privacy.test.ts` — `deleting an inviter releases their pending invite and the reserve moves up; their join requests are gone`

- [x] **Step 1:** тест → FAIL → реализация → PASS.
- [x] **Step 2:** `pnpm test`, `pnpm typecheck`, `pnpm test:ui`. Expected: всё зелёное.
- [x] **Step 3:** Commit «Гости по ссылке: политика и README».
- [x] **Step 4 (с согласия пользователя):** `pnpm release --staging`; на staging проверить `shareMessage` (нужен ли inline-режим в BotFather), заявку, принятие; затем `pnpm release` и `deployment.md` (миграции 0028 и 0029, переустановка вебхука).
