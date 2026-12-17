# Tasks

## 1. Претенденты в ядре

- [x] 1.1 В `packages/core/src/awards.ts` у результата MVP добавить `contenders: { userId, points, place }[]` (следующие за победителями до трёх человек в тройке, равные последнему входят все, пустой список не пишется, у наград по позициям поля нет); в `MatchAwardsDto['mvp']` — `contenders?: { userId, name, photoUrl, points, place }[]`. Проверка: новые случаи в `packages/core/test/awards.test.ts` (два претендента; MVP на двоих → один; трое равных MVP → ни одного; равенство на третьем месте → оба; очки только у MVP → поля нет; MVP не присуждён → `null`) проходят, `pnpm --filter @altynka/core exec vitest run test/awards.test.ts`.

## 2. API итогов

- [x] 2.1 В `getMatchReview` (`apps/worker/src/domain/ratings.ts`) заполнить имена и фото претендентов так же, как у победителей. Проверка: тест в `apps/worker/test/domain/awards.test.ts` или `ratings.test.ts`: закрытый опрос отдаёт `awards.mvp.contenders` с очками и без числа голосов, а открытый — без наград.
- [x] 2.2 Закрепить, что пост «Церемония» и поздравление не получают претендентов. Проверка: тест ленты в `apps/worker/test/domain/feed.test.ts` проверяет, что в `payload_json` церемонии нет `contenders`.

## 3. Вид в мини-аппе (после согласования макетов)

- [x] 3.1 Макеты блока «Награды матча» с тройкой: два варианта на CSS приложения, темы тёмная, светлая, чёрная, белая, ширина 320 px с длинными именами, состояния (два претендента, один, MVP на двоих). Проверка: владелец выбрал вариант и сказал «имплементируй».
- [x] 3.2 `MatchAwards.tsx` и `styles/ratings.css` по выбранному макету, при необходимости правки в `mono.css`. Проверка: тесты в `apps/miniapp/test/Ratings.test.tsx` (два претендента с местами и очками, ссылки на профили, без претендентов блок как раньше).
- [x] 3.3 Playwright: в `tests/ui/player-ratings.spec.ts` закрытый опрос с претендентами, axe в тёмной и светлой темах; в фикстуру `tests/ui/long-world.ts` добавить претендентов, чтобы `horizontal-scroll.spec.ts` и `mono-themes.spec.ts` проверили их на 320 px и в чёрной и белой темах. Проверка: эти спеки зелёные.

## 4. Документация

- [x] 4.1 README, раздел о наградах: в итогах у MVP видны два ближайших претендента с очками. Проверка: текст совпадает со спекой `match-awards`.

## 5. Проверки и выкладка

- [x] 5.1 `pnpm test`, `pnpm typecheck`, `pnpm test:ui` зелёные.
- [ ] 5.2 `pnpm release --staging`, проверка в тестовом боте; затем `pnpm release` из `main` с зелёным CI, запись `deployment.md` в папке изменения.

## Workflow follow-up

- После прод-релиза заархивировать изменение (`openspec-archive-change`), дельта перенесётся в `openspec/specs/match-awards/spec.md`.
