-- Удаляет тестовые данные из seed.sql, posts.sql и find.sql.
DELETE FROM team_matches WHERE home_community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001) OR away_community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM wanted_responses WHERE user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR ad_id IN (SELECT id FROM wanted_ads WHERE author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001));
DELETE FROM wanted_ads WHERE author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM match_requests WHERE user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR event_id IN (SELECT e.id FROM events e JOIN communities c ON c.id=e.community_id WHERE c.tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM signups WHERE event_id IN (SELECT e.id FROM events e JOIN communities c ON c.id=e.community_id WHERE c.tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM user_post_reactions WHERE user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR post_id IN (SELECT id FROM user_posts WHERE author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001));
DELETE FROM comments WHERE author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR (target_kind = 'user_post' AND target_id IN (SELECT id FROM user_posts WHERE author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001)));
DELETE FROM activity WHERE user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR actor_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001);
DELETE FROM media WHERE owner_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001);
DELETE FROM user_posts WHERE author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM follows WHERE follower_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001) OR (target_kind='user' AND target_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910100 AND -910001)) OR (target_kind='community' AND target_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001));
DELETE FROM feed_reactions WHERE event_id IN (SELECT e.id FROM events e JOIN communities c ON c.id=e.community_id WHERE c.tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM feed_posts WHERE community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM events WHERE community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM memberships WHERE community_id IN (SELECT id FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001);
DELETE FROM communities WHERE tg_chat_id BETWEEN -910100 AND -910001;
DELETE FROM users WHERE tg_id BETWEEN -910100 AND -910001;
