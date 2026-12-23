-- Свои посты, фото, комментарии, реакции и активность (openspec/changes/user-posts). Только добавления.
CREATE TABLE `user_posts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`author_user_id` integer REFERENCES `users`(`id`),
	`community_id` integer REFERENCES `communities`(`id`),
	`audience` text DEFAULT 'groups' NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`edited_at` integer,
	`deleted_at` integer,
	`moderation_hidden` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `user_posts_author_time` ON `user_posts` (`author_user_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `user_posts_community_time` ON `user_posts` (`community_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `media` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`owner_user_id` integer NOT NULL REFERENCES `users`(`id`),
	`key` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`size` integer NOT NULL,
	`data` text NOT NULL,
	`post_id` integer REFERENCES `user_posts`(`id`),
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `media_key` ON `media` (`key`);
--> statement-breakpoint
CREATE INDEX `media_post` ON `media` (`post_id`,`position`);
--> statement-breakpoint
CREATE INDEX `media_owner_time` ON `media` (`owner_user_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `comments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`target_kind` text NOT NULL,
	`target_id` integer NOT NULL,
	`target_slot` text DEFAULT '' NOT NULL,
	`author_user_id` integer REFERENCES `users`(`id`),
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `comments_target` ON `comments` (`target_kind`,`target_id`,`target_slot`,`id`);
--> statement-breakpoint
CREATE INDEX `comments_author_time` ON `comments` (`author_user_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `user_post_reactions` (
	`post_id` integer NOT NULL REFERENCES `user_posts`(`id`),
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`reaction` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`post_id`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`kind` text NOT NULL,
	`actor_user_id` integer REFERENCES `users`(`id`),
	`target_kind` text NOT NULL,
	`target_id` integer NOT NULL,
	`preview` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`read_at` integer
);
--> statement-breakpoint
CREATE INDEX `activity_user_time` ON `activity` (`user_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `activity_target` ON `activity` (`target_kind`,`target_id`);
--> statement-breakpoint
CREATE TABLE `comment_notices` (
	`user_id` integer NOT NULL REFERENCES `users`(`id`),
	`target_kind` text NOT NULL,
	`target_id` integer NOT NULL,
	`last_sent_at` integer DEFAULT 0 NOT NULL,
	`pending` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `target_kind`, `target_id`)
);
