-- Истории, опросы, закладки и закреплённые посты (openspec/changes/social-mechanics). Только добавления.
ALTER TABLE `user_posts` ADD `expires_at` integer;
--> statement-breakpoint
ALTER TABLE `user_posts` ADD `pinned_at` integer;
--> statement-breakpoint
CREATE INDEX `user_posts_expires` ON `user_posts` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `story_views` (
	`post_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`viewed_at` integer NOT NULL,
	PRIMARY KEY(`post_id`, `user_id`),
	FOREIGN KEY (`post_id`) REFERENCES `user_posts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `post_polls` (
	`post_id` integer PRIMARY KEY NOT NULL,
	`options_json` text NOT NULL,
	FOREIGN KEY (`post_id`) REFERENCES `user_posts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `poll_votes` (
	`post_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`option` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`post_id`, `user_id`),
	FOREIGN KEY (`post_id`) REFERENCES `user_posts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `post_saves` (
	`user_id` integer NOT NULL,
	`post_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `post_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`post_id`) REFERENCES `user_posts`(`id`) ON UPDATE no action ON DELETE no action
);
