-- Оценка за матч — среднее без одной самой низкой и одной самой высокой оценки. Итоги match_scores
-- дополнительно хранят минимум и максимум; средняя = (total - min_score - max_score) / (votes - 2) при votes >= 3.
-- Применять до деплоя Worker, который читает новые столбцы. Старый Worker с ними работает как раньше.
ALTER TABLE `match_scores` ADD `min_score` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `match_scores` ADD `max_score` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `match_scores` SET
  `min_score` = (SELECT min(v.`score`) FROM `player_votes` v WHERE v.`event_id` = `match_scores`.`event_id` AND v.`recipient_id` = `match_scores`.`user_id`),
  `max_score` = (SELECT max(v.`score`) FROM `player_votes` v WHERE v.`event_id` = `match_scores`.`event_id` AND v.`recipient_id` = `match_scores`.`user_id`);
--> statement-breakpoint
DROP TRIGGER `player_vote_match_score`;
--> statement-breakpoint
CREATE TRIGGER player_vote_match_score AFTER INSERT ON player_votes BEGIN
  INSERT INTO match_scores(event_id, user_id, total, votes, min_score, max_score) VALUES (NEW.event_id, NEW.recipient_id, NEW.score, 1, NEW.score, NEW.score)
  ON CONFLICT(event_id, user_id) DO UPDATE SET total = total + excluded.total, votes = votes + 1,
    min_score = min(min_score, excluded.min_score), max_score = max(max_score, excluded.max_score);
END;
