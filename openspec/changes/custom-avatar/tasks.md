# Tasks

## 1. Сервер

- [x] 1.1 Миграция `0031_custom_photo.sql`: `custom_photo_url` в `users`. Проверка: `pnpm test:migrations`.
- [x] 1.2 `identityMiddleware` берёт `custom_photo_url`, если он задан, вместо фото из initData. Проверка: `apps/worker/test/api/feed.test.ts`.
- [x] 1.3 «Удалить мои данные» обнуляет `custom_photo_url`. Проверка: `apps/worker/test/domain/privacy.test.ts`.

## 2. Документация

- [x] 2.1 `privacy.html`: своя аватарка, дата редакции.

## 3. Релиз

- [ ] 3.1 После релиза поставить аватарку Бахти (`users.id = 5`) в проде, записать прежнее `photo_url` в `deployment.md`.
