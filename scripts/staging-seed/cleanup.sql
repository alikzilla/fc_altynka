-- Удаляет тестовые данные из seed.sql.
DELETE FROM follows WHERE follower_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR (target_kind='user' AND target_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001)) OR (target_kind='community' AND target_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001));
DELETE FROM feed_reactions WHERE event_id IN (SELECT e.id FROM events e JOIN communities c ON c.id=e.community_id WHERE c.tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM feed_posts WHERE community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM events WHERE community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM memberships WHERE community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001;
DELETE FROM users WHERE tg_id BETWEEN -910100 AND -910001;
