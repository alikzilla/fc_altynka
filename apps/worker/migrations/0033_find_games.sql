-- Поиск: города, открытые матчи и заявки, объявления «ищу» (openspec/changes/find-games). Только добавления.
ALTER TABLE `users` ADD `city` text;
--> statement-breakpoint
ALTER TABLE `communities` ADD `city` text;
--> statement-breakpoint
ALTER TABLE `events` ADD `open_spots` integer;
--> statement-breakpoint
CREATE TABLE `match_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`event_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`decided_by` integer,
	`decided_at` integer,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `match_requests_event_user` ON `match_requests` (`event_id`, `user_id`);
--> statement-breakpoint
CREATE INDEX `match_requests_user_time` ON `match_requests` (`user_id`, `created_at`);
--> statement-breakpoint
CREATE TABLE `wanted_ads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`author_user_id` integer,
	`community_id` integer,
	`city` text NOT NULL,
	`position` text,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`closed_at` integer,
	FOREIGN KEY (`author_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`community_id`) REFERENCES `communities`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `wanted_ads_city_time` ON `wanted_ads` (`city`, `expires_at`);
--> statement-breakpoint
CREATE INDEX `wanted_ads_author` ON `wanted_ads` (`author_user_id`);
--> statement-breakpoint
CREATE TABLE `wanted_responses` (
	`ad_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`ad_id`, `user_id`),
	FOREIGN KEY (`ad_id`) REFERENCES `wanted_ads`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
