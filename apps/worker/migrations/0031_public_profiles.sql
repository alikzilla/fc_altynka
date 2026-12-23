-- Публичные профили, открытые команды, подписки, блокировки и жалобы (openspec/changes/public-profiles-follows).
-- Только добавления: старый Worker с новыми столбцами и таблицами работает как раньше. Применять до деплоя Worker.
-- По умолчанию всё закрыто: профили видны только своим группам, команды закрыты.
ALTER TABLE `users` ADD `profile_visibility` text DEFAULT 'groups' NOT NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD `moderation_hidden` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `communities` ADD `public` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `communities` ADD `moderation_hidden` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
-- Кого называет пост: JSON-массив id людей, 0 — гость без профиля. NULL — пост опубликован до этой миграции.
ALTER TABLE `feed_posts` ADD `people_json` text;
--> statement-breakpoint
CREATE TABLE `follows` (
	`follower_id` integer NOT NULL REFERENCES `users`(`id`),
	`target_kind` text NOT NULL,
	`target_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`follower_id`, `target_kind`, `target_id`)
);
--> statement-breakpoint
CREATE INDEX `follows_target` ON `follows` (`target_kind`, `target_id`);
--> statement-breakpoint
CREATE TABLE `blocks` (
	`blocker_id` integer NOT NULL REFERENCES `users`(`id`),
	`blocked_id` integer NOT NULL REFERENCES `users`(`id`),
	`created_at` integer NOT NULL,
	PRIMARY KEY(`blocker_id`, `blocked_id`)
);
--> statement-breakpoint
CREATE INDEX `blocks_blocked` ON `blocks` (`blocked_id`);
--> statement-breakpoint
CREATE TABLE `reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`reporter_id` integer NOT NULL REFERENCES `users`(`id`),
	`target_kind` text NOT NULL,
	`target_id` integer NOT NULL,
	-- Для поста: target_id — матч, target_slot — слот (пост переписывается, а матч и слот остаются).
	`target_slot` text DEFAULT '' NOT NULL,
	`reason` text NOT NULL,
	`comment` text,
	`status` text DEFAULT 'open' NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reports_open` ON `reports` (`reporter_id`, `target_kind`, `target_id`, `target_slot`) WHERE `status` = 'open';
--> statement-breakpoint
CREATE INDEX `reports_reporter_time` ON `reports` (`reporter_id`, `created_at`);
--> statement-breakpoint
CREATE INDEX `reports_target` ON `reports` (`target_kind`, `target_id`, `target_slot`);
