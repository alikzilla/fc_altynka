# Proposal

## Why

Владелец попросил поставить игроку Бахти другую аватарку в приложении. Сейчас фото профиля всегда берётся из подписанного Telegram initData и перезаписывается при каждом входе в мини-апп, так что поменять его в базе вручную нельзя: при следующем входе Telegram вернёт прежнее.

## What Changes

- В профиле появляется своя аватарка `users.custom_photo_url`. Пока она задана, вход в мини-апп не перетирает `photo_url` фото из Telegram, и сам человек тоже видит её у себя.
- Аватарку ставит владелец вручную в D1: `custom_photo_url` и `photo_url` получают одно значение (картинка `data:image/jpeg;base64,…`, чтобы не класть фото в публичный репозиторий). Интерфейса для этого нет.
- Чтобы вернуть фото из Telegram, достаточно обнулить `custom_photo_url`: при следующем входе `photo_url` снова возьмётся из initData.
- «Удалить мои данные» обнуляет и своё фото.

## Capabilities

### Modified Capabilities

- `groups`: требование «Общий профиль и данные по членству» — фото профиля может быть своей аватаркой вместо фото из Telegram.

## Impact

- `apps/worker/migrations/0031_custom_photo.sql`: столбец `custom_photo_url` в `users`. Применять до деплоя Worker; старый Worker с ним работает как раньше.
- `apps/worker/src/auth/middleware.ts`, `src/db/schema.ts`, `src/domain/privacy.ts`.
- `apps/miniapp/public/privacy.html`: строка про аватарку и дата редакции.
