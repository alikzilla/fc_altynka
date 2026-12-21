# Документация

## С чего начать

- [README проекта](../README.md) — запуск, конфигурация и деплой.
- [PRODUCT.md](../PRODUCT.md) — назначение продукта и пользовательские сценарии.
- [DESIGN.md](../DESIGN.md) — актуальные правила интерфейса и навигации.
- [Устройство мини-приложения](../apps/miniapp/README.md) — папки, зависимости и команды.
- [Брендбук](brandbook.md).
- [Посты в канале новостей](channel-posts.md) — журнал публикаций бота в @fc_altynka_news.

## Как система ведёт себя сейчас

[`openspec/specs/`](../openspec/specs/) — требования и сценарии по возможностям: запись, составы, игра, деньги, рейтинг,
награды, лента, статистика, календарь, площадки, группы, уведомления, приватность, защита API.

## Изменения

- Новое изменение: `openspec/changes/<имя>/` — `proposal.md`, `design.md`, `tasks.md` и дельты спек.
  Скиллы `openspec-propose` → `openspec-apply-change` → `openspec-archive-change`.
- Сделанные изменения: [`openspec/changes/archive/`](../openspec/changes/archive/), папка `ГГГГ-ММ-ДД-<имя>` на фичу.
  В старых папках (до 16.12.2026) лежат исходные документы: `design.md` (спека), `plan.md` (план),
  `review.md` (проверка), `deployment.md` (запись о прод-релизе). Они фиксируют решения на дату написания,
  пути и интерфейс в них могли устареть.

Ключевые старые документы:

- [Первый дизайн бота](../openspec/changes/archive/2026-11-03-football-sbor-bot/design.md) и [аудит проекта](../openspec/changes/archive/2026-11-04-airofit-redesign/project-audit.md).
- [Сценарии и тексты бота](../openspec/changes/archive/2026-11-04-bot-delivery/copy.md), [доставка сообщений](../openspec/changes/archive/2026-11-04-bot-delivery/review.md).
- [Рейтинги](../openspec/changes/archive/2026-11-05-player-ratings/design.md), [игровая статистика](../openspec/changes/archive/2026-11-06-game-statistics/review.md), [таймер игры](../openspec/changes/archive/2026-11-25-game-timer/design.md).
