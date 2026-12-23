# Тестовые команды и игроки для staging

Только для staging: в прод синтетические данные не кладём.

- `seed.sql`: 4 открытые команды и 1 закрытая, 25 игроков (часть с закрытым профилем), по 3 сыгранных матча с постами в ленте и подписки между ними. У всех `tg_id` и `tg_chat_id` отрицательные, с настоящими они не совпадут. Повторный запуск ничего не дублирует.
- `cleanup.sql`: удаляет всё это.

```bash
cd apps/worker
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/seed.sql
pnpm exec wrangler d1 execute fc-altynka-staging --env staging --remote --file ../../scripts/staging-seed/cleanup.sql
```
