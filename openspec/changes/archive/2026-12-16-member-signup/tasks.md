# Запись участника другом — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** любой участник группы записывает на матч одного или нескольких участников той же группы под их профилями; записанные получают личное сообщение и могут отказаться.

**Architecture:** обычные строки `signups` с новой колонкой `added_by`. Домен `addMembers` вставляет записи по порядку выбора и шлёт в EventSync notice `added`; EventSync отправляет записанным личные сообщения. Мини-апп: кнопка «Добавить» → «Кого добавить» → шторка с множественным выбором.

**Tech Stack:** Cloudflare Workers + D1 (Drizzle), Hono + zod, grammY-рендер, React 19 + TanStack Query, vitest (workers pool, happy-dom), Playwright.

**Spec:** `openspec/changes/member-signup/design.md`, `specs/signups/spec.md`, `specs/notifications/spec.md`; макеты — canvas «Гости по ссылке и запись участника — макеты» (`Main`, `MemberPicker`, `RosterMarks`).

## Global Constraints

- Тексты интерфейса и бота — на русском, слова из дизайна дословно: «Добавить», «Кого добавить», «Участника группы», «Друга», «Записать участников», «Добавить N участников», «записал: Имя», «Открыть матч».
- Миграция `0028_signup_added_by.sql`, применяется на remote D1 до деплоя Worker.
- D1: не больше 100 связанных параметров в запросе; `userIds` в запросе — от 1 до 20.
- Объектные маршруты `/events/:id/*` уже проверяют членство в группе матча (`scopeCommunity`).
- Новые персональные данные (`added_by`) → `privacy.html` (дата редакции) и `deleteMyData` с тестом.

## Review Focus

- Двойное нажатие «Добавить» или два друга записывают одного человека одновременно → одна запись (уникальный индекс `signups_event_user`), второй получает `already_signed_up` в `skipped`. Тест в Task 1.
- Записанный недавно сам вышел (окно `RESTORE_WINDOW_MS`) → возвращается на прежнее место, как в `joinEvent`. Тест в Task 1.
- Записавший убирает запись → это выход через `left_at` (резерв продвигается, notice `promoted`), а не удаление строки. Тест в Task 1.
- В списке выбора нет уже записанных и вышедших из группы; человек из чужой группы в `userIds` → `skipped: not_found`. Тест в Task 3.
- Шторка выбора на 320 px с длинными именами без пробелов не прокручивается вбок. Тест в Task 4.

---

### Task 1: Данные и домен `addMembers`

**Files:**
- Create: `apps/worker/migrations/0028_signup_added_by.sql`
- Modify: `apps/worker/migrations/meta/_journal.json` (idx 28, tag `0028_signup_added_by`)
- Modify: `apps/worker/src/db/schema.ts` (`signups.addedBy: integer('added_by').references(() => users.id)`)
- Modify: `apps/worker/src/sync/port.ts` (Notice `{ kind: 'added'; signupIds: number[]; byUserId: number }`)
- Modify: `apps/worker/src/domain/events.ts` (`addMembers`, права в `removeSignupUnsafe`, `insertSignup` с `addedBy`)
- Modify: `apps/worker/src/domain/privacy.ts` (обнулить `added_by`, где записавший — удаляемый)
- Test: `apps/worker/test/domain/events.test.ts`, `apps/worker/test/domain/privacy.test.ts`

**Interfaces:**
- Produces: `addMembers(d: Deps, eventId: number, actorId: number, userIds: number[]): Promise<AddMembersResult>`;
  `type AddMembersResult = { kind: 'ok'; added: { userId: number; signupId: number; kind: 'main' | 'reserve'; position: number }[]; skipped: { userId: number; reason: 'already_signed_up' | 'not_found' | 'self' }[] } | { kind: 'closed' } | { kind: 'not_found' }`.
- Produces: `SignupRow.addedBy: number | null`.

- [x] **Step 1: Тесты** в `test/domain/events.test.ts`:
  - `addMembers records two groupmates in pick order with added_by and one sync` — записывает `[b, c]`; в очереди `seq` b < c, у обоих `addedBy = actor`; последний `sync` содержит `{ kind: 'added', signupIds: [sb, sc], byUserId: actor }`; `kind` и `position` совпадают с очередью.
  - `addMembers skips the already signed up, outsiders and the actor` — `b` уже записан, `x` не в группе, `actor` сам → `skipped` с `already_signed_up`, `not_found`, `self`; `added` пуст → `sync` не вызывается.
  - `concurrent addMembers for the same person keep one signup` — `Promise.all` двух вызовов от разных акторов → одна строка, второй в `skipped: already_signed_up`.
  - `a member who just left is restored to the old place when added` — `leaveEvent`, затем `addMembers` в пределах `RESTORE_WINDOW_MS` → прежний `seq`.
  - `the adder removes the added player like a leave; others cannot` — `removeSignup(d, sid, { userId: actor, role: 'player' })` → `'ok'`, у строки `leftAt = d.now`, первый из резерва в `promoted`; посторонний игрок → `'forbidden'`.
  - `addMembers on a closed match returns closed` — после `cancelEvent`.
- [x] **Step 2:** `pnpm --filter @altynka/worker exec vitest run test/domain/events.test.ts` — новые тесты падают (`addMembers` нет).
- [x] **Step 3: Миграция и схема.** `ALTER TABLE signups ADD COLUMN added_by integer REFERENCES users(id);` с комментарием на русском; запись в `_journal.json` (`when` больше 1796030000000).
- [x] **Step 4: `addMembers`** в `domain/events.ts`, обёрнутая `guardRosterMutation`, как соседние функции. Актор — активный участник группы матча (`eventMember`), иначе `not_found`; запись закрыта — `closed`. Для каждого `userId` по порядку: `self`, `not_found` (не `eventMember`), восстановление в окне `canRestore` (с `addedBy = actor`), иначе `insertSignup` с `addedBy`; `isUniqueViolation` → `already_signed_up`. Одна загрузка очереди до и после, один `syncEvent` с `movesNotices` и notice `added` (только если `added` не пуст). `insertSignup` получает необязательный `addedBy`.
- [x] **Step 5: Права.** В `removeSignupUnsafe`: если `s.userId !== null && s.addedBy === actor.userId && !canManage(actor.role)` → выход как в `leaveEventUnsafe` (`leftAt`, удалить `teamAssignments`), иначе прежняя логика.
- [x] **Step 6: Удаление данных.** В `deleteMyData`: `UPDATE signups SET added_by = NULL WHERE added_by = userId`. Тест в `test/domain/privacy.test.ts`: `deleting the adder clears added_by on signups they made` — запись другого игрока остаётся, `addedBy = null`.
- [x] **Step 7:** `pnpm --filter @altynka/worker exec vitest run test/domain/events.test.ts test/domain/privacy.test.ts` — PASS; `pnpm --filter @altynka/worker typecheck` — без ошибок.
- [x] **Step 8: Commit** `Запись участника другом: данные и домен`.

### Task 2: Личное сообщение «Тебя записали»

**Files:**
- Modify: `apps/worker/src/sync/plan.ts` (`MergedNotice` `{ kind: 'added'; signupIds: number[]; byUserId: number }`, `mergeNotices`, `unmerge`)
- Modify: `apps/worker/src/render/notices.ts` (`OutNotice` `{ kind: 'added'; people: PersonView[]; byName: string }`, `renderNotice` → `''`)
- Modify: `apps/worker/src/sync/parts.ts` (`resolveNotice` для `added`: люди из `view`, имя записавшего из `users`)
- Modify: `apps/worker/src/sync/personal.ts` (`notice` для `added`)
- Modify: `apps/worker/src/render/personal.ts` (`personalAdded`)
- Test: `apps/worker/test/sync/plan.test.ts`, `apps/worker/test/render/personal.test.ts`, `apps/worker/test/sync/EventSync.test.ts`

**Interfaces:**
- Consumes: Notice `added` из Task 1.
- Produces: `personalAdded(env: LinkEnv, view: EventView, person: PersonView, byName: string): Rendered`.

- [x] **Step 1: Тесты.**
  - `plan.test.ts`: `added notices merge per adder and drop people no longer signed up` — два `added` от одного `byUserId` склеиваются, signupId, которого нет в `view`, отбрасывается на этапе `resolveNotice` (тест на `resolveNotice` рядом); `unmerge` возвращает исходный notice.
  - `personal.test.ts`: `personalAdded names the adder, place and time, with a match button` — для человека в основе №3: строка `<b>Тимур записал тебя на матч · 7 ноября</b>`, строка `Ты в основе, №3.`, строка времени и поля как в `personalMovement`, последняя строка `Не сможешь — открой матч и нажми «Не иду».`, кнопка `Открыть матч` с `startapp=e5`; для резерва — `Ты в резерве, №1.`
  - `EventSync.test.ts`: `an added player gets a private message, the group gets nothing new` — после `addMembers` и прогона будильника `FakeTg.sent` содержит одно личное сообщение записанному и ни одного сообщения-уведомления в группу.
- [x] **Step 2:** запустить эти три файла — новые тесты падают.
- [x] **Step 3: Реализация.** `mergeNotices` собирает `added` по `byUserId` (порядок первого появления), отбрасывает отменённый `cancelled`-ом набор как остальные. `personal.notice`: для каждого `p` с `tgId` — `deliver(p.tgId, \`pm:added:${p.signupId}\`, personalAdded(...))`; недоступность — без запасного сообщения в группу. `renderNotice` для `added` — `''`. Только `collecting` и `scheduled` матчи, как у `moves`.
- [x] **Step 4:** три файла — PASS.
- [x] **Step 5: Commit** `Запись участника другом: личное сообщение`.

### Task 3: API и DTO

**Files:**
- Modify: `packages/core/src/api.ts` (`SignupDto.addedByName?: string | null`, `SignupDto.addedByUserId?: number | null`; `EventMemberDto { userId: number; displayName: string; photoUrl: string | null }`; `AddMembersDto`)
- Modify: `apps/worker/src/domain/eventView.ts` (поля в `dto`, имя записавшего через уже загруженный `byId`)
- Modify: `apps/worker/src/api/events.ts` (`GET /events/:id/members`, `POST /events/:id/members`)
- Modify: `apps/worker/src/domain/events.ts` (`groupmatesToAdd(db, eventId): Promise<EventMemberDto[]>`)
- Test: `apps/worker/test/api/events.test.ts`

**Interfaces:**
- Consumes: `addMembers` (Task 1).
- Produces: `GET /api/events/:id/members` → `EventMemberDto[]` (активные участники группы матча без активной записи, по `displayName` `localeCompare(…, 'ru')`); `POST /api/events/:id/members` body `{ userIds: number[] }` (zod: 1–20 положительных целых, без повторов) → `AddMembersDto = { added: { userId: number; kind: 'main' | 'reserve'; position: number }[]; skipped: { userId: number; reason: 'already_signed_up' | 'not_found' | 'self' }[] }`; `409 { error: 'closed' }`; чужой матч — `404`.

- [x] **Step 1: Тесты** в `test/api/events.test.ts`:
  - `a player lists groupmates not yet signed up and adds two of them` — список без себя-записанного и без уже записанных; `POST` с двумя id → `added` из двух; `GET /api/events/:id` показывает у них `addedByName` = имя игрока, `addedByUserId` = его id.
  - `adding validates the body and the match` — пустой массив и 21 id → `400`; отменённый матч → `409 closed`; матч чужой группы → `404`.
  - `an outsider in userIds is skipped as not_found`.
- [x] **Step 2:** `pnpm --filter @altynka/worker exec vitest run test/api/events.test.ts` — падают.
- [x] **Step 3: Реализация** маршрутов и `groupmatesToAdd` (один запрос с `NOT EXISTS` по активным `signups`, без списка id в параметрах).
- [x] **Step 4:** тесты — PASS; `pnpm typecheck` — без ошибок.
- [x] **Step 5: Commit** `Запись участника другом: API`.

### Task 4: Мини-апп

**Files:**
- Create: `apps/miniapp/src/screens/AddMembers.tsx` (`AddChoiceSheet`, `AddMembersSheet`)
- Modify: `apps/miniapp/src/screens/EventList.tsx` (кнопка «Добавить», пометка «записал: Имя», `canRemove` для записавшего)
- Modify: `apps/miniapp/src/styles/app.css` (строка выбора и круглая отметка — по макету `MemberPicker`)
- Test: `apps/miniapp/test/AddMembers.test.tsx`, `apps/miniapp/test/MatchPage.test.tsx` (если там проверяется «Добавить друга»), `tests/ui/add-members.spec.ts`

**Interfaces:**
- Consumes: `GET/POST /api/events/:id/members`, `SignupDto.addedByName/addedByUserId` (Task 3).
- Produces: `AddChoiceSheet({ onMembers, onFriend, onClose })`, `AddMembersSheet({ eventId, onClose, onAdded })`.

- [x] **Step 1: Тесты** `test/AddMembers.test.tsx`:
  - `choosing «Участника группы» opens the picker` — в шторке «Кого добавить» две кнопки: «Участника группы», «Друга».
  - `the add button appears after the first pick and counts people` — нет кнопки «Добавить…» до отметки; после двух отметок — «Добавить 2 участников», после одной — «Добавить 1 участника»; строки — кнопки с `aria-pressed`.
  - `search filters by name, case-insensitive`.
  - `adding sends the picked ids in pick order, toasts and closes` — `api.send('POST', '/api/events/5/members', { userIds: [12, 10] })`; тост `Записали 2 участников`; для одного человека — `Айдос в основе, №8` / `Мест нет, Айдос в резерве №1`; если всех пропустили — `Айдос уже записан`; `409 closed` — `Запись уже закрыта`.
  - `the list says when nobody is left to add` — пустой ответ → текст `Все участники группы уже записаны`.
  - В `EventList`: строка с `addedByName` показывает `записал: Тимур`; у записавшего строка открывает действия с «Убрать из списка».
- [x] **Step 2:** `pnpm --filter @altynka/miniapp exec vitest run test/AddMembers.test.tsx` — падают.
- [x] **Step 3: Реализация** по макетам: `ActionSheet` с заголовком «Кого добавить» и `sheet-action` с шевроном; `AddMembersSheet` — `ActionSheet` «Записать участников», поле «Поиск», список строк-кнопок (Avatar, имя, `.pick-dot`/`.pick-dot.on` с галочкой), футер только при выборе. «Друга» открывает существующий `AddGuestSheet`. Блокировка повторного нажатия — как в `AddGuestSheet` (`locked` ref, «Записываем…»).
- [x] **Step 4: Playwright** `tests/ui/add-members.spec.ts` (импорт из `./fixtures`): тёмная и светлая тема, 320 и 390 px, имена без пробелов длиной 40 символов; отметить двух, кнопка видна в окне, axe без нарушений (`wcag2a`, `wcag2aa`, `wcag21aa`).
- [x] **Step 5:** `pnpm --filter @altynka/miniapp exec vitest run` и `pnpm exec playwright test tests/ui/add-members.spec.ts tests/ui/horizontal-scroll.spec.ts --project=chromium` — PASS.
- [x] **Step 6: Commit** `Запись участника другом: мини-апп`.

### Task 5: Документы, проверки, выкладка

**Files:**
- Modify: `apps/miniapp/public/privacy.html` (участники матча видят, кто кого записал; дата редакции — день релиза)
- Modify: `README.md` (раздел о записи: «Добавить» → «Участника группы»)

- [x] **Step 1:** Тексты в `privacy.html` и README.
- [x] **Step 2:** `pnpm test`, `pnpm typecheck`, `pnpm test:ui` — всё зелёное.
- [x] **Step 3: Commit** `Запись участника другом: политика и README`.
- [x] **Step 4:** `pnpm release --staging` (миграция `0028` применяется скриптом до деплоя), проверка в тестовой группе: запись двух участников, личное сообщение, «Не иду» записанного, «Убрать» записавшим.
- [x] **Step 5:** после согласия пользователя — PR, слияние, `pnpm backup`, `pnpm release`; `deployment.md` в папке изменения.
