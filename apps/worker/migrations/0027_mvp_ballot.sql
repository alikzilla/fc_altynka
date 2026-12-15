-- MVP по бюллетеню «Золотого мяча»: голосующий ставит до трёх игроков по местам. Место входит в ключ,
-- один игрок в одном бюллетене — один раз. Прежние голоса становятся первыми местами.
DROP TRIGGER review_submission_awards;
--> statement-breakpoint
CREATE TABLE `award_votes_new` (
	`event_id` integer NOT NULL,
	`author_id` integer NOT NULL,
	`award` text NOT NULL,
	`place` integer DEFAULT 1 NOT NULL,
	`recipient_id` integer NOT NULL,
	PRIMARY KEY(`event_id`, `author_id`, `award`, `place`),
	FOREIGN KEY (`event_id`) REFERENCES `match_reviews`(`event_id`),
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`),
	FOREIGN KEY (`recipient_id`) REFERENCES `users`(`id`),
	FOREIGN KEY (`event_id`,`author_id`) REFERENCES `review_submissions`(`event_id`,`user_id`),
	FOREIGN KEY (`event_id`,`recipient_id`) REFERENCES `match_participants`(`event_id`,`user_id`),
	CONSTRAINT "award_vote_kind" CHECK(`award` in ('mvp', 'forward', 'midfielder', 'defender', 'goalkeeper')),
	CONSTRAINT "award_vote_other" CHECK(`author_id` <> `recipient_id`),
	CONSTRAINT "award_vote_place" CHECK(typeof(`place`) = 'integer' and `place` between 1 and 3 and (`award` = 'mvp' or `place` = 1))
);
--> statement-breakpoint
INSERT INTO `award_votes_new`(event_id, author_id, award, place, recipient_id)
  SELECT event_id, author_id, award, 1, recipient_id FROM `award_votes`;
--> statement-breakpoint
DROP TABLE `award_votes`;
--> statement-breakpoint
ALTER TABLE `award_votes_new` RENAME TO `award_votes`;
--> statement-breakpoint
CREATE INDEX `award_votes_recipient` ON `award_votes` (`recipient_id`,`event_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `award_votes_ballot` ON `award_votes` (`event_id`,`author_id`,`award`,`recipient_id`);
--> statement-breakpoint
-- Число — первое место (награды по позициям и MVP из одного игрока), массив MVP — места по порядку.
CREATE TRIGGER review_submission_awards AFTER INSERT ON review_submissions BEGIN
  INSERT INTO award_votes(event_id, author_id, award, place, recipient_id)
  SELECT NEW.event_id, NEW.user_id, a.key, 1, a.value
  FROM json_each(NEW.payload_json, '$.awards') a WHERE a.type = 'integer'
  UNION ALL
  SELECT NEW.event_id, NEW.user_id, a.key, p.key + 1, p.value
  FROM json_each(NEW.payload_json, '$.awards') a, json_each(a.value) p WHERE a.type = 'array';
END;
