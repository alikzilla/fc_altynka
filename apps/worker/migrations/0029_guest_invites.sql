-- Гости по ссылке: приглашение держит место 10 минут; принявший занимает его своим профилем.
ALTER TABLE `signups` ADD `invite_token` text;
ALTER TABLE `signups` ADD `invite_expires_at` integer;
CREATE UNIQUE INDEX `signups_invite_token` ON `signups` (`invite_token`) WHERE `invite_token` IS NOT NULL;
-- Ссылка группы с одобрением (создаёт бот при первой заявке) и право бота «Добавлять участников».
ALTER TABLE `communities` ADD `join_link` text;
ALTER TABLE `communities` ADD `can_invite` integer DEFAULT 0 NOT NULL;
-- Заявки гостей в группу: opened — гость открыл ссылку, pending — Telegram прислал заявку.
CREATE TABLE `join_requests` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `community_id` integer NOT NULL REFERENCES communities(id),
  `user_id` integer NOT NULL REFERENCES users(id),
  `event_id` integer REFERENCES events(id),
  `status` text NOT NULL,
  `created_at` integer NOT NULL,
  `requested_at` integer,
  `decided_by` integer REFERENCES users(id),
  `decided_at` integer
);
CREATE UNIQUE INDEX `join_requests_open` ON `join_requests` (`community_id`, `user_id`) WHERE `status` IN ('opened', 'pending');
