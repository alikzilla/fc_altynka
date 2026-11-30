-- D1 считает прочитанные строки. Рейтинги и награды читали все голоса игроков на каждый запрос,
-- корона MVP пересчитывалась по голосам прошлых матчей. Здесь — готовые итоги и флаг короны.
-- Нумерация 0025: 0023–0024 заняты веткой любимого клуба (уже на staging D1).

-- Итоги оценок: сумма и число оценок игрока в матче. Ведёт триггер; средняя = total / votes.
CREATE TABLE `match_scores` (
	`event_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`total` integer NOT NULL,
	`votes` integer NOT NULL,
	PRIMARY KEY(`event_id`, `user_id`),
	FOREIGN KEY (`event_id`) REFERENCES `match_reviews`(`event_id`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE INDEX `match_scores_user` ON `match_scores` (`user_id`, `event_id`);
--> statement-breakpoint
INSERT INTO `match_scores` (`event_id`, `user_id`, `total`, `votes`)
SELECT `event_id`, `recipient_id`, sum(`score`), count(*) FROM `player_votes` GROUP BY `event_id`, `recipient_id`;
--> statement-breakpoint
-- Голоса только добавляются (их не меняют и не удаляют), поэтому достаточно триггера на вставку.
CREATE TRIGGER player_vote_match_score AFTER INSERT ON player_votes BEGIN
  INSERT INTO match_scores(event_id, user_id, total, votes) VALUES (NEW.event_id, NEW.recipient_id, NEW.score, 1)
  ON CONFLICT(event_id, user_id) DO UPDATE SET total = total + excluded.total, votes = votes + 1;
END;
--> statement-breakpoint
-- Действующий MVP группы. Пересчитывается, когда закрывается голосование (крон и досрочное закрытие).
ALTER TABLE `memberships` ADD `reigning_mvp` integer DEFAULT false NOT NULL;
--> statement-breakpoint
-- Срок закрытия последнего голосования группы, уже учтённого в короне; NULL — корону ещё не считали.
ALTER TABLE `communities` ADD `crown_closes_at` integer;
