# Tasks

## 1. Мини-апп

- [x] 1.1 `screens/AwardsShow.tsx`: `awardsShowSteps` (порядок от вратаря до MVP, пропуск неприсуждённых, разделённые места) и `AwardsStories` (тизер → имя по касанию, назад, клавиши, «Готово» и «Объявить заново»). Проверка: `pnpm --filter @altynka/miniapp exec vitest run test/AwardsShow.test.tsx`.
- [x] 1.2 `components/AwardsShowBanner.tsx` на закрытом опросе над «Наградами матча», маршрут `/event/:id/awards` и скелетон. Проверка: тот же тест.
- [x] 1.3 Каждый шаг помещается на 320 и 390 px без наложений и прокрутки вбок, axe без нарушений. Проверка: `pnpm exec playwright test tests/ui/awards-show.spec.ts --project=chromium`.

## 2. Документация

- [x] 2.1 README, раздел о наградах: экран объявления. Проверка: текст совпадает со спекой `match-awards`.
