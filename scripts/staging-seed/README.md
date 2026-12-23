# Тестовые команды и игроки для staging

Только для staging: в прод синтетические данные не кладём.

- `seed.sql`: 4 открытые команды и 1 закрытая, 25 игроков (часть с закрытым профилем), по 3 сыгранных матча с постами в ленте и подписки между ними. У всех `tg_id` и `tg_chat_id` отрицательные, с настоящими они не совпадут. Повторный запуск ничего не дублирует.
- `posts.sql` (после `seed.sql`): посты игроков и команд «Все» с комментариями и реакциями — для своих постов (`USER_POSTS_ENABLED`). Повторный запуск тоже ничего не дублирует.
- `find.sql` (после `seed.sql`): города команд и игроков, четыре открытых матча со свободными местами и четыре объявления «ищу» — для «Найти игру»; три сыгранных матча команд для таблицы Алматы и один ждущий вызов. Даты матчей — конец декабря 2026 и начало января 2027; когда пройдут, поправь их в файле.
- `engage.sql` (после `seed.sql` и `posts.sql`): четыре истории (три игрока и команда) с просмотрами, опрос с голосами и закреплённый пост команды. Истории живут 24 часа от запуска — чтобы они снова появились, запусти файл ещё раз. Истории видны соигрокам и подписчикам: подпишись на тестового игрока или команду, и их кружки появятся над лентой.
- `cleanup.sql`: удаляет всё это.

```bash
cd apps/worker
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/seed.sql
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/posts.sql
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/find.sql
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/engage.sql
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/cleanup.sql
```
