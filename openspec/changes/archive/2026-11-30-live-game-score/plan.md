# Живой счёт и время на «Открыть игру» — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** организатор ведёт счёт прямо на экране игры с автосохранением и переходит к следующей игре через шторку подтверждения; во вкладке «Игры» на кнопке «Открыть игру» видно время таймера.

**Architecture:** живой счёт — отдельное значение в строке `events` (`game_live_json`), по образцу таймера: «последний пишущий выигрывает» по `updatedAt`, без `gameRevision` и без `sync.request`. Протокол отдаёт его полем `live`; опрос `GET /events/:id/games` читает ту же строку. Запись игры идёт старой ручкой `POST /games/results` и очищает живой счёт в той же записи строки.

**Tech Stack:** TypeScript, Hono + zod, D1/Drizzle, Cloudflare vitest pool, React 19, TanStack Query, Vitest + Testing Library, Playwright.

**Spec:** `openspec/changes/archive/2026-11-30-live-game-score/design.md`

## Global Constraints

- Тексты интерфейса, README — на русском.
- `GAME_GOAL_LIMIT = 2` — одна константа в `packages/core`.
- Миграция `0026_game_live`; `0023`/`0024` заняты веткой клубов, `0025` уже на `main`.
- Живой счёт не читает лишних строк D1: только строка `events`, которую уже читает `getEvent`.
- Запись живого счёта: один условный `UPDATE` строки `events`; не меняет `gameRevision`, не вызывает `sync.request`.
- Клиент отправляет живой счёт с дебаунсом 1000 мс и `{ refresh: false }` (без `altynka:mutation`).
- Опрос вкладки «Игры» — 10 000 мс, пока вкладка видна и `protocol.state === 'playing'`; опрос экрана игры — 3 000 мс; ответ в полёте не перекрывается следующим.
- `POST/PATCH /games/results` лимит голов не проверяют; шторка исправления прошлых игр — без лимита.
- Новая ручка — `requireRole('organizer')`, как таймер.
- Plain relative imports; при переносе файла править импорты тестов и `vi.mock`.

## Review Focus

1. **Неподтверждённое локальное изменение против опроса.** Организатор нажал «+», через 500 мс пришёл опрос со старым счётом — на экране должен остаться новый счёт (тест в задаче 5: `keeps an unconfirmed local change over an older poll`).
2. **Восстановленный отменой счёт больше лимита.** После отмены игры со счётом 3:1 организатор меняет автора гола — запись принимается (сервер разрешает до `max(GAME_GOAL_LIMIT, сохранённый счёт стороны)`), а «+» недоступен (тесты в задачах 2 и 6).
3. **Матч завершили или игру записали с другого телефона, пока у этого телефона висит отправка.** Запись живого счёта получает 409, локальное значение сбрасывается, на экране остаётся счёт сервера, без вечной переотправки (тест в задаче 5: `drops a pending change the server rejects for good`).
4. **Повтор «Записать и перейти» после неясного ответа** уходит с тем же `requestId` и не дублирует игру, даже после перезагрузки экрана (тест в задаче 6: `retries the advance with the same request after a reload`).
5. **Вкладка «Игры» после записи игры с другого телефона** продолжает опрос и показывает новую пару, «Ждём старта» и затем время нового таймера (тест в задаче 7: `keeps polling between games`).

---

### Task 1: Core — лимит голов, прогоны голов и тип живого счёта

Прогоны голов (`GoalRuns`) переезжают из mini app в core: сервер переводит живой счёт в `GameResultInput` и обратно (отмена).

**Files:**
- Create: `packages/core/src/goalRuns.ts` (содержимое `apps/miniapp/src/lib/gameGoalRuns.ts` без изменений логики)
- Create: `packages/core/test/goalRuns.test.ts` (перенос `apps/miniapp/test/gameGoalRuns.test.ts` + новые тесты)
- Delete: `apps/miniapp/src/lib/gameGoalRuns.ts`, `apps/miniapp/test/gameGoalRuns.test.ts`
- Modify: `packages/core/src/games.ts` (константа, типы, `live` в `GameProtocolDto`, `gameWonByGoals`)
- Modify: `packages/core/src/index.ts` (`export * from './goalRuns'`)
- Modify: `apps/miniapp/src/screens/GameResultSheet.tsx`, `apps/miniapp/src/lib/gameDraft.ts` (импорт из `@altynka/core`)

**Interfaces:**
- Produces (`@altynka/core`):
  - `GAME_GOAL_LIMIT = 2`
  - `type GoalRun = { signupId: number | null; assist?: number | null; goals: number }`, `type GoalRuns = [GoalRun[], GoalRun[]]`
  - `goalRunsFromInput(input, pair, roster): GoalRuns`, `inputFromGoalRuns(input, runs): GameResultInput`, `authorAt`, `assistAt`, `changeGoalCount`, `setGoalAuthor`, `setGoalAssist`, `validGoalRuns` — те же сигнатуры, что сейчас в mini app
  - `runsScore(runs: GoalRuns): GameScore` — сумма голов по сторонам
  - `interface GameLive { gameSequence: number; updatedAt: number; runs: GoalRuns }`
  - `GameProtocolDto.live?: GameLive | null`
  - `gameWonByGoals(score: GameScore, limit = GAME_GOAL_LIMIT): boolean` — `score.some(n => n >= limit)`

- [ ] **Step 1:** Перенести тест-файл в `packages/core/test/goalRuns.test.ts` с импортом из `../src/goalRuns`, добавить:

```ts
test('runsScore sums goals per side', () => {
  expect(runsScore([[{ signupId: 1, assist: null, goals: 2 }], [{ signupId: null, assist: null, goals: 1 }]])).toEqual([2, 1]);
});
test('gameWonByGoals is reached at the limit', () => {
  expect(GAME_GOAL_LIMIT).toBe(2);
  expect(gameWonByGoals([1, 1])).toBe(false);
  expect(gameWonByGoals([2, 0])).toBe(true);
  expect(gameWonByGoals([0, 3])).toBe(true);
});
```

- [ ] **Step 2:** `pnpm --filter @altynka/core exec vitest run test/goalRuns.test.ts` — FAIL (модуля нет).
- [ ] **Step 3:** Перенести модуль, добавить `runsScore`, `GameLive`, `GAME_GOAL_LIMIT`, `gameWonByGoals`, поле `live` в DTO, экспорт; поправить импорты в mini app, удалить старые файлы.
- [ ] **Step 4:** `pnpm --filter @altynka/core exec vitest run && pnpm typecheck && pnpm --filter @altynka/miniapp exec vitest run test/GameResultSheet.test.tsx test/gameDraft.test.ts` — PASS.
- [ ] **Step 5:** Commit `core: goal runs, the goal limit and the live score type move to core`.

---

### Task 2: Worker — колонка, ручка `PUT /games/live` и поле `live` в протоколе

**Files:**
- Create: `apps/worker/migrations/0026_game_live.sql` — `ALTER TABLE events ADD COLUMN game_live_json TEXT;`
- Modify: `apps/worker/migrations/meta/_journal.json` (idx 26, `when` 1796010000000, tag `0026_game_live`)
- Create: `scripts/game-live-migration.test.mjs`; Modify: `package.json` (`test:migrations` включает его)
- Modify: `apps/worker/src/db/schema.ts` (`gameLiveJson: text('game_live_json')`)
- Create: `apps/worker/src/domain/gameLive.ts`
- Modify: `apps/worker/src/domain/gameStart.ts` (`live` в `gameProtocolFromEvent`)
- Modify: `apps/worker/src/api/games.ts` (ручка)
- Test: `apps/worker/test/domain/gameLive.test.ts`, `apps/worker/test/api/games.test.ts`, `apps/worker/test/api/rowReads.test.ts`

**Interfaces:**
- Consumes: `GameLive`, `GoalRuns`, `inputFromGoalRuns`, `runsScore`, `GAME_GOAL_LIMIT` (задача 1).
- Produces:
  - `parseStoredLive(json: string | null): GameLive | null` — битое значение → `null`
  - `setGameLive(d: Deps, eventId: number, input: GameLive): Promise<{ kind: 'ok'; live: GameLive } | { kind: 'not_found' | 'conflict' | 'invalid' }>`
  - `currentLive(stored: GameLive | null, played: number): GameLive | null` — значение только для игры `played + 1`
  - `validResult(state, pair, input)` экспортируется из `domain/games.ts` для повторного использования
  - `PUT /api/events/:id/games/live` → `200 { live }` | 400/404/409 `{ error }`

Правила `setGameLive` (как `setGameTimer`): матч идёт (`protocolVersion === 1`, `startedAt` есть, `completedAt` нет, не отменён); `gameSequence === games.length + 1`, иначе `conflict`; `updatedAt` в пределах 6 ч от `d.now`; прогоны: `goals` — положительные целые, `signupId`/`assist` — `null` или положительные целые; `validResult(state, currentPair, inputFromGoalRuns({score:[0,0],scorers:[]}, runs))`; для каждой стороны `runsScore(runs)[side] <= Math.max(GAME_GOAL_LIMIT, storedScore[side])`, где `storedScore` — счёт сохранённого живого значения той же игры (или `[0,0]`). Сохранённое значение той же игры с большим `updatedAt` → `ok` с сохранённым. Условный `UPDATE` по прежнему `game_live_json`, одна повторная попытка. zod: `runs` — кортеж двух массивов по ≤ 100 элементов.

- [ ] **Step 1: Тесты домена** в `gameLive.test.ts` (фикстура `gameFixture`, старт как в `gameTimer.test.ts`):
  - `saves the live score without touching the revision or Telegram` — `setGameLive` → `ok`; `getGameProtocol(...).live` равен значению; `gameRevision` прежний; `FakeSync.calls` пуст.
  - `keeps the newer value` — запись с меньшим `updatedAt` возвращает сохранённое.
  - `conflicts for another game and after the finish` — `gameSequence: 2` → `conflict`; после `completedAt` → `conflict`; несуществующий матч → `not_found`.
  - `rejects a score over the limit, a stranger and a bad author count` — `[3 гола, 0]` → `invalid`; автор из отдыхающей команды → `invalid`.
  - `allows a restored score over the limit to be edited` — вручную записать в строку `game_live_json` значение 3:1 этой игры, затем `setGameLive` с тем же счётом 3:1 и другим автором → `ok`; 4:1 → `invalid`.
  - `hides a live score of a past game` — `currentLive({gameSequence:1,...}, 1)` → `null`.
- [ ] **Step 2: API-тест** в `test/api/games.test.ts`: `PUT /games/live` игроком → 403; организатором → 200 `{ live }`; `GET /games` отдаёт `protocol.live`. В `rowReads.test.ts`: `PUT /games/live` читает не больше строк, чем `PUT /games/timer` (тем же способом `recordingD1`, что тесты таймера там).
- [ ] **Step 3: Тест миграции** `scripts/game-live-migration.test.mjs`: применить миграции `< '0026'`, вставить матч, применить `0026`, проверить `game_live_json IS NULL` у существующей строки и `PRAGMA foreign_key_check` пуст.
- [ ] **Step 4:** Запустить — FAIL: `pnpm --filter @altynka/worker exec vitest run test/domain/gameLive.test.ts test/api/games.test.ts test/api/rowReads.test.ts`, `pnpm test:migrations`.
- [ ] **Step 5:** Реализовать миграцию, схему, `domain/gameLive.ts`, поле `live: active ? currentLive(parseStoredLive(ev.gameLiveJson), games.length) : null`, ручку; `pnpm --filter @altynka/worker types` не нужен (биндинги не меняются).
- [ ] **Step 6:** Те же команды — PASS; `pnpm typecheck` — PASS.
- [ ] **Step 7:** Commit `worker: live score of the current game, stored next to the timer`.

---

### Task 3: Worker — запись, отмена, исправление и завершение трогают живой счёт

**Files:**
- Modify: `apps/worker/src/domain/gameStore.ts` (`GameStoredCommand.gameLiveJson?: string | null`, пишется в том же `UPDATE`)
- Modify: `apps/worker/src/domain/games.ts` (`mutateGames`, `finishGameSession`)
- Test: `apps/worker/test/domain/games.test.ts`, `apps/worker/test/domain/gameFinish.test.ts`

**Interfaces:**
- Consumes: `goalRunsFromInput` (задача 1), `parseStoredLive` (задача 2).
- Produces: поведение, на которое опираются задачи 6–7: после `record` — `protocol.live === null`; после `undo` — `protocol.live` = отменённая игра (`gameSequence = removed.sequence`, `updatedAt = d.now`, `runs = goalRunsFromInput(removed, removed.pair, state.roster)`); после `edit`, сменившего `currentPair`, — `null`; иначе `edit` не трогает; `finish` — `null`.

- [ ] **Step 1: Тесты** в `games.test.ts`:
  - `recording a game clears the live score`
  - `undo turns the removed game into the live score` — счёт и авторы совпадают с отменённой игрой; живой счёт следующей игры, если был, заменён.
  - `an edit that changes the current pair clears the live score` — три команды, одна записанная игра 1:0, живой счёт игры 2; исправить игру 1 на 0:1 → `live === null`.
  - `an edit that keeps the pair keeps the live score` — исправить автора гола в игре 1.
  - в `gameFinish.test.ts`: `finishing clears the live score`.
- [ ] **Step 2:** `pnpm --filter @altynka/worker exec vitest run test/domain/games.test.ts test/domain/gameFinish.test.ts` — FAIL.
- [ ] **Step 3:** Реализовать: `mutateGames` вычисляет `gameLiveJson` (`undefined` = не трогать) и передаёт в `commitGameCommand`; `finishGameSession` передаёт `null`. Идемпотентный повтор (`previousGameCommand`) живой счёт не трогает.
- [ ] **Step 4:** Те же тесты + весь worker — PASS: `pnpm --filter @altynka/worker exec vitest run`.
- [ ] **Step 5:** Commit `worker: recording, undo, edits and the finish keep the live score in step`.

---

### Task 4: Mini app — блок счёта выносится из шторки результата

Чистый рефакторинг: поведение шторки не меняется, её тесты не правятся (кроме импортов).

**Files:**
- Create: `apps/miniapp/src/components/GameScoreEntry.tsx`
- Modify: `apps/miniapp/src/screens/GameResultSheet.tsx`
- Test: `apps/miniapp/test/GameResultSheet.test.tsx` (без изменений), `apps/miniapp/test/GameScoreEntry.test.tsx`

**Interfaces:**
- Produces: `GameScoreEntry({ ev, protocol, pair, runs, editable, maxGoals, onChange }: { ev: EventDetailDto; protocol: GameProtocolDto; pair: GamePair; runs: GoalRuns; editable: boolean; maxGoals?: number; onChange(runs: GoalRuns): void })` — «−/+», строки голов, выбор автора и паса, «… ещё раз», «Показать ещё голы», плейсхолдер. Внутреннее состояние (раскрытая строка, видимые голы, появление) — внутри. Со `maxGoals` «+» обеих сторон недоступен, когда `gameWonByGoals(runsScore(runs), maxGoals)`. Вне компонента остаются: сулифа, заметки о черновике, лишние авторские голы, подвал шторки.

- [ ] **Step 1:** `GameScoreEntry.test.tsx`: `disables both plus buttons at the goal limit` (runs 2:0, `maxGoals={2}` → обе «Добавить гол …» disabled, «Убрать гол …» первой команды enabled); `calls onChange with a new goal` (клик «+» → `onChange` с прогоном `{signupId:null,goals:1}`).
- [ ] **Step 2:** `pnpm --filter @altynka/miniapp exec vitest run test/GameScoreEntry.test.tsx` — FAIL.
- [ ] **Step 3:** Вынести разметку и обработчики из `GameResultSheet` в компонент.
- [ ] **Step 4:** `pnpm --filter @altynka/miniapp exec vitest run test/GameScoreEntry.test.tsx test/GameResultSheet.test.tsx test/GameScreen.test.tsx test/MatchGames.test.tsx` — PASS.
- [ ] **Step 5:** Commit `miniapp: the score and goal cards become a component shared by the sheet and the game screen`.

---

### Task 5: Mini app — хук живого счёта с автосохранением

**Files:**
- Create: `apps/miniapp/src/lib/gameLiveStore.ts` (ожидающее значение в `localStorage`, ключ `altynka:game-live:<eventId>`)
- Create: `apps/miniapp/src/lib/gameLiveState.ts` (`effectiveLive`)
- Create: `apps/miniapp/src/hooks/useLiveScore.ts`
- Test: `apps/miniapp/test/gameLiveState.test.ts`, `apps/miniapp/test/useLiveScore.test.tsx`

**Interfaces:**
- Consumes: `GameLive`, `GoalRuns`, `runsScore` (задача 1); `PUT /api/events/:id/games/live` (задача 2); `isFinalRejection` (`lib/gameTimerState.ts`); `toServerTime` (`lib/serverClock.ts`).
- Produces:
  - `readPendingLive(eventId): GameLive | null`, `writePendingLive(eventId, live)`, `clearPendingLive(eventId)`
  - `type LocalLive = { live: GameLive; confirmedAt: number | null }`
  - `effectiveLive(ev: EventDetailDto, local: LocalLive | null): GameLive | null` — та же логика, что `effectiveTimer` (`lib/gameTimerState.ts`), с `protocol.live`
  - `useLiveScore(ev: EventDetailDto): { live: GameLive | null; runs: GoalRuns; change(next: GoalRuns | ((current: GoalRuns) => GoalRuns)): void; saveState: 'saved' | 'saving' | 'offline'; pending: boolean; error: string | null; discard(): void }` — `runs` = `live?.runs ?? [[],[]]`; `change` применяет сразу, пишет в `localStorage`, через 1000 мс тишины шлёт `PUT` с `{ refresh: false }`; `updatedAt = Math.max(toServerTime(performance.now()), (live?.updatedAt ?? 0) + 1)`; при новом снимке протокола (опрос) неподтверждённое значение, которое не в полёте, переотправляется; окончательный отказ → локальное значение сбрасывается, `error = 'Счёт не сохранился: данные игры изменились.'`; `discard()` — сбросить локальное (после записи игры).

- [ ] **Step 1: Тесты** (`vi.useFakeTimers`, `api.send` замокан):
  - `gameLiveState.test.ts`: `prefers the newer of server and local`, `ignores a local value of another game`, `drops a confirmed write once a later snapshot arrives`.
  - `useLiveScore.test.tsx`: `sends one request after a burst of changes` (3 вызова `change` за 300 мс → после 1000 мс один `PUT` с последними `runs` и `{ refresh: false }`); `keeps an unconfirmed local change over an older poll`; `resends a pending change after a reload` (значение в `localStorage` → при монтировании и снимке уходит `PUT`); `drops a pending change the server rejects for good` (409 → `runs` сервера, `error` задан, `localStorage` пуст).
- [ ] **Step 2:** `pnpm --filter @altynka/miniapp exec vitest run test/gameLiveState.test.ts test/useLiveScore.test.tsx` — FAIL.
- [ ] **Step 3:** Реализовать три файла.
- [ ] **Step 4:** Те же тесты — PASS.
- [ ] **Step 5:** Commit `miniapp: the live score saves itself a second after the last tap`.

---

### Task 6: Mini app — экран игры: счёт в карточке пары, шторка гола, «К следующей игре», предупреждения

Вид утверждён по макетам (спека, раздел «Экран игры», ссылка на макеты там же). Исходники макетов с точными
значениями CSS лежат в workspace исполнителя (`mockups/*.dc.html`): `VariantB` (экран), `GameOver` (два гола),
`Player` (игрок), `GoalSheet` (шторка «+»), `ConfirmSheet` (шторка записи). Классы `mock-*` — только для макета;
в коде — свои классы в `apps/miniapp/src/styles/game-screen.css` на токенах темы (`var(--…)`), со светлой темой
в `themes.css`.

**Files:**
- Create: `apps/miniapp/src/components/LiveScoreBoard.tsx` (счёт в карточке пары: рамки «+ / цифра / −», состояние сохранения, строка «… забили два — игра окончена»; режим только для чтения с авторами)
- Create: `apps/miniapp/src/components/GoalPicker.tsx` (одна строка гола: «Кто забил?» с раскрытым списком, «… ещё раз», строка «↳ Пас» со списком — вынести из `GameScoreEntry`, `GameScoreEntry` переиспользует его)
- Create: `apps/miniapp/src/screens/GoalSheet.tsx`, `apps/miniapp/src/screens/NextGameSheet.tsx`
- Create: `apps/miniapp/src/components/LiveGoalsCard.tsx` (карточка «Голы и пасы» на экране)
- Modify: `apps/miniapp/src/components/GameScoreEntry.tsx`, `apps/miniapp/src/screens/GameScreen.tsx`, `apps/miniapp/src/screens/gameProtocolActions.tsx`, `apps/miniapp/src/lib/gameDraft.ts`, `apps/miniapp/src/styles/game-screen.css`, `apps/miniapp/src/styles/themes.css`
- Test: `apps/miniapp/test/GameScreen.test.tsx`, `apps/miniapp/test/GoalSheet.test.tsx`, `apps/miniapp/test/NextGameSheet.test.tsx`, `apps/miniapp/test/GameResultSheet.test.tsx` (без изменений — регрессия), `tests/ui/game-screen.spec.ts`, `tests/ui/horizontal-scroll.spec.ts`, `tests/ui/game-statistics-fixture.ts`

**Interfaces:**
- Consumes: `useLiveScore` (задача 5; `change` принимает и значение, и функцию `current => runs`), `GameScoreEntry` (задача 4), core: `gameWonByGoals`, `GAME_GOAL_LIMIT`, `runsScore`, `inputFromGoalRuns`, `changeGoalCount`, `setGoalAuthor`, `setGoalAssist`, `nextGamePair`, `resolveFirstRest`; `applyGameProtocol`.
- Produces:
  - `GoalPicker({ ev, protocol, team, runs, side, index, editable, onAuthor(signupId|null), onAssist(signupId|null) })`
  - `GoalSheet({ ev, protocol, side, runs, index, onClose, onConfirm(runs) })` — `index === null` → новый гол (кнопка «Засчитать гол», на подтверждение добавляет гол с выбранными автором/пасом в конец стороны), иначе правка существующего (кнопка «Сохранить»); пока не подтверждено, живой счёт не меняется
  - `LiveScoreBoard({ ev, protocol, runs, editable, saveState, onPlus(side), onMinus(side) })`, `saveState: 'saved' | 'saving' | 'offline'`
  - `gameDraft.ts`: `interface GameAdvanceDraft { version: 1; requestId: string; expectedRevision: number; gameSequence: number; input: GameResultInput }`, `readGameAdvance`, `writeGameAdvance`, `clearGameAdvance` (ключ по `eventId` и `userId`, как `GameFinishDraft`)
  - `NextGameSheet({ ev, protocol, runs, onClose, onDone })`
  - `FinishMatchSheet` получает проп `unsaved: { sequence: number; score: GameScore } | null`
  - `undoLabel(protocol: GameProtocolDto): string` в `gameProtocolActions.tsx`

Копия (точно):
- карточка пары: «Счёт»; сохранение: «Сохранено · видят все» / «Сохраняем…» / «Нет сети — отправим позже»; предел: `${Команда} забили два — игра окончена` (имя команды из `teamAppearance`; число из `GAME_GOAL_LIMIT` словом «два» только при 2 — иначе цифрой)
- шторка гола: заголовок «Гол Красных» — родительный падеж названия команды (`…ые` → `…ых`, `…ие` → `…их`; иное название — `Гол команды «${name}»`), маленькая чистая функция с тестом; подзаголовок `Счёт станет ${a} : ${b}`; «Кто забил?», «Выбрать игрока», «Оставить без автора», «↳ Пас: выбрать», «Без паса»; кнопки «Засчитать гол» / «Сохранить»; подпись «Автора и пас можно указать позже»
- карточка голов: «Голы и пасы», пусто — «Голов пока нет»
- шторка записи: `Записать игру ${N}?`; «Авторы» — `${assigned} из ${total} — остальных можно указать позже`; «Следующая пара»; «Отдыхают»; сулифа как в `GameResultSheet` («Кто сел по сулифа?»); кнопка «Записать и перейти» / «Записываем…» / «Повторить»; подпись «Ошиблись — «Отменить последнюю запись» в меню «⋯»»; ошибки — 409: «Данные матча изменились. Проверь счёт и повтори.», 403: «Изменять результаты может организатор этой группы.», прочие 4xx: «Проверь счёт и выбор по сулифа.», сеть: «Не удалось подтвердить запись. Повтори — игра не продублируется.»
- `undoLabel`: при живом счёте не 0:0 — `Убрать результат игры ${last}? Счёт игры ${last+1} (${a}:${b}) тоже пропадёт.`, иначе `Убрать результат игры ${last}?`
- `FinishMatchSheet`: `Игра ${sequence} (${a}:${b}) не записана — она не попадёт в таблицу.`

Поведение: «+» → `GoalSheet` нового гола; «−» → `live.change(current => changeGoalCount(current, side, -1))` сразу; при `gameWonByGoals` «+» обеих сторон `disabled`; «К следующей игре» (primary) в `MatchAction`, когда `gameWonByGoals(score)` или `timer.status !== 'waiting' && timer.remainingSec <= 0`, иначе в панели только «⋯»; в меню «⋯» первым пунктом «К следующей игре». `NextGameSheet` отправляет `POST /api/events/:id/games/results` с `requestId`/`expectedRevision` из `GameAdvanceDraft` (создаётся при первом нажатии, живёт до успеха или 4xx); успех → `applyGameProtocol`, `clearGameAdvance`, `live.discard()`, `onDone()`. Игрок: `LiveScoreBoard editable={false}` с авторами, без `LiveGoalsCard`.

- [ ] **Step 1: Тесты Testing Library:**
  - `GameScreen.test.tsx`: `shows the score board instead of the result button`; `plus opens the goal sheet and the goal counts only after confirming`; `closing the goal sheet leaves the score`; `minus removes the last goal at once`; `disables both plus buttons and shows the winner line at two goals`; `shows «К следующей игре» when the time is over`; `offers «К следующей игре» in the menu at any score`; `shows the live score and authors read-only to a player`; `warns about the next game score in the undo confirmation`; `FinishMatchSheet warns about an unsaved game`.
  - `GoalSheet.test.tsx`: `adds a goal with author and pass`; `adds a goal without an author`; `edits the author of an existing goal`; `offers the previous author again`.
  - `NextGameSheet.test.tsx`: `records the game and closes`; `asks who sat out after a first draw with three teams`; `names the next pair and who rests`; `retries the advance with the same request after a reload`.
- [ ] **Step 2:** `pnpm --filter @altynka/miniapp exec vitest run test/GameScreen.test.tsx test/GoalSheet.test.tsx test/NextGameSheet.test.tsx` — FAIL.
- [ ] **Step 3:** Реализовать компоненты, экран, шторки, `undoLabel`, проп `unsaved`, черновик перехода, стили (тёмная и светлая темы).
- [ ] **Step 4:** Тесты шага 1 + `GameResultSheet.test.tsx` + `GameScoreEntry.test.tsx` — PASS.
- [ ] **Step 5: Playwright.** Фикстура: обработчик `PUT /games/live` и поле `live`. `game-screen.spec.ts`: сценарии «Внести результат» заменить на «+» → шторка → «Засчитать гол» → … → «К следующей игре» → «Записать и перейти»; axe без нарушений на экране и обеих шторках. `horizontal-scroll.spec.ts`: экран игры с живым счётом, шторка гола и шторка записи на 320 px с длинными именами. Снять скриншоты экрана, обеих шторок (390 px, тёмная и светлая тема) в workspace и сверить с макетами по отступам и размерам. Запуск: `pnpm build && pnpm exec playwright test tests/ui/game-screen.spec.ts tests/ui/horizontal-scroll.spec.ts --project=chromium --project=webkit-game-screen` — PASS (известные падения WebKit `game-screen.spec` на `main` — сверить, что те же, а не новые).
- [ ] **Step 6:** Commit `miniapp: the game screen keeps the score in the pair card and moves on through a confirmation`.

---

### Task 7: Mini app — вкладка «Игры»: время на кнопке, живой счёт, опрос раз в 10 с

**Files:**
- Create: `apps/miniapp/src/hooks/useGamePoll.ts` (вынос опроса из `GameScreen`)
- Create: `apps/miniapp/src/hooks/useTimerClock.ts`
- Modify: `apps/miniapp/src/lib/serverClock.ts` (`noteEventServerTime(ev: EventDetailDto): void` — вынос из `useGameTimer`)
- Modify: `apps/miniapp/src/hooks/useGameTimer.ts`, `apps/miniapp/src/screens/GameScreen.tsx`, `apps/miniapp/src/screens/MatchGames.tsx`
- Test: `apps/miniapp/test/MatchGames.test.tsx`, `apps/miniapp/test/useGamePoll.test.tsx`, `tests/ui/game-statistics.spec.ts`

**Interfaces:**
- Consumes: `effectiveTimer` (`lib/gameTimerState.ts`), `timerRemainingSec`, `timerPhase`, `serverNow`, `applyGameProtocol`, `undoLabel` и проп `unsaved` (задача 6), `runsScore` (задача 1).
- Produces:
  - `useGamePoll(eventId: number | string, active: boolean, intervalMs: number): void` — опрос `GET /api/events/:id/games` → `applyGameProtocol(id, protocol, serverNow)`; только при `document.visibilityState === 'visible'`, без перекрытия ответа в полёте, плюс опрос на `visibilitychange`; если пришёл протокол с `state !== 'playing'`, инвалидирует `resourceKey('/api/events/:id')`. `GameScreen` вызывает `useGamePoll(id, playing, 3000)`, вкладка — `useGamePoll(ev.id, protocol.state === 'playing', 10000)`.
  - `useTimerClock(ev: EventDetailDto): { status: 'running' | 'paused'; remainingSec: number; phase: TimerPhase } | null` — `null` без таймера; тикает раз в 1000 мс, пока идёт.

Кнопка «Открыть игру» во вкладке (все три варианта в `MatchGames`): при `clock` — SVG-значок «играть» + `M:SS` (идёт), SVG-значок паузы + `M:SS` (пауза), `Время +M:SS` (время вышло); значки `aria-hidden`, цифры `tabular-nums`, вид — по макету `TabButton`; `aria-label`: `Открыть игру, осталось M:SS` / `Открыть игру, пауза, M:SS` / `Открыть игру, добавленное время M:SS`. Формат — `clockText` из `components/GameTimer.tsx` (экспортирован). Без таймера — «Открыть игру». В карточке текущей игры — живой счёт вместо «VS» (`a : b`, по макету `TabButton`), если он не 0:0. Меню вкладки: `undoLabel(protocol)`; `FinishMatchSheet unsaved=…`.

- [ ] **Step 1: Тесты:**
  - `useGamePoll.test.tsx`: `polls every interval while visible`; `skips while hidden`; `does not overlap a slow reply`; `invalidates the match card once the game is no longer playing`.
  - `MatchGames.test.tsx`: `shows the time on «Открыть игру» while the timer runs` (`▶ 4:37`, `aria-label` «Открыть игру, осталось 4:37»); `shows the pause and added time`; `shows «Открыть игру» without a timer`; `shows the live score in the current game card`; `keeps polling between games` (опрос возвращает протокол со следующей парой и `timer: null` → «Открыть игру», следующий опрос через 10 с с таймером → время).
- [ ] **Step 2:** `pnpm --filter @altynka/miniapp exec vitest run test/useGamePoll.test.tsx test/MatchGames.test.tsx` — FAIL.
- [ ] **Step 3:** Реализовать хуки, вынос из `useGameTimer`/`GameScreen`, вкладку.
- [ ] **Step 4:** `pnpm --filter @altynka/miniapp exec vitest run` — PASS.
- [ ] **Step 5: Playwright** `game-statistics.spec.ts`: кнопка с временем при таймере в фикстуре; `pnpm build && pnpm exec playwright test tests/ui/game-statistics.spec.ts --project=chromium --project=webkit-games` — PASS.
- [ ] **Step 6:** Commit `miniapp: «Открыть игру» shows the game time and the tab follows the game every 10 s`.

---

### Task 8: README и полная проверка

**Files:**
- Modify: `README.md` (раздел «Экран игры и таймер» и абзац о записи результата во «Вкладке «Игры»»)

- [ ] **Step 1:** Описать: живой счёт на экране игры (автосохранение через секунду, видят все участники, не попадает в таблицу до записи), правило двух голов (`GAME_GOAL_LIMIT`), «К следующей игре» и шторку, отмену с возвратом счёта, сброс при смене пары, предупреждение при завершении, ручку `PUT /api/events/:id/games/live` и колонку `events.game_live_json`, время на «Открыть игру» и опрос вкладки раз в 10 с; убрать упоминание «Внести результат» на экране игры.
- [ ] **Step 2:** `pnpm typecheck && pnpm test && pnpm test:migrations && pnpm test:ui` — всё PASS (кроме заранее известных падений WebKit на `main`, если они воспроизводятся — перечислить в итоге).
- [ ] **Step 3:** Commit `docs: README on the live score and the game time on the tab`.
