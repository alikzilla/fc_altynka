-- Матчи команд: вызовы, результаты, рейтинг (openspec/changes/team-matches). Только добавления.
CREATE TABLE `team_matches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`home_community_id` integer NOT NULL,
	`away_community_id` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`date` text NOT NULL,
	`start_time` text,
	`place` text,
	`message` text DEFAULT '' NOT NULL,
	`created_by` integer,
	`created_at` integer NOT NULL,
	`decided_by` integer,
	`decided_at` integer,
	`home_event_id` integer,
	`away_event_id` integer,
	`home_report_home` integer,
	`home_report_away` integer,
	`away_report_home` integer,
	`away_report_away` integer,
	`reported_by` integer,
	`reported_at` integer,
	`confirmed_at` integer,
	FOREIGN KEY (`home_community_id`) REFERENCES `communities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`away_community_id`) REFERENCES `communities`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decided_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`home_event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`away_event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reported_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `team_matches_home` ON `team_matches` (`home_community_id`, `status`);
--> statement-breakpoint
CREATE INDEX `team_matches_away` ON `team_matches` (`away_community_id`, `status`);
--> statement-breakpoint
CREATE INDEX `team_matches_status_time` ON `team_matches` (`status`, `reported_at`);
--> statement-breakpoint
ALTER TABLE `events` ADD `team_match_id` integer;
