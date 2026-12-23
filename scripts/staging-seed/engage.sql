-- Истории, опрос и закреплённый пост для staging (после seed.sql и posts.sql). Истории живут 24 часа от запуска:
-- чтобы увидеть их снова, запусти файл ещё раз. Повторный запуск не дублирует опрос, голоса и закреп.
INSERT INTO user_posts (author_user_id, community_id, audience, text, created_at, expires_at)
SELECT u.id, NULL, 'public', 'Разминка перед игрой. Кто сегодня на Барыс Арене? 🔥', CAST(strftime('%s','now') AS INTEGER) * 1000 - 3600000, CAST(strftime('%s','now') AS INTEGER) * 1000 + 82800000
FROM users u WHERE u.tg_id = -910001 AND NOT EXISTS (SELECT 1 FROM user_posts p WHERE p.author_user_id = u.id AND p.expires_at > CAST(strftime('%s','now') AS INTEGER) * 1000);
INSERT INTO user_posts (author_user_id, community_id, audience, text, created_at, expires_at)
SELECT u.id, NULL, 'public', 'Новые бутсы, первая игра в них сегодня в 21:00', CAST(strftime('%s','now') AS INTEGER) * 1000 - 7200000, CAST(strftime('%s','now') AS INTEGER) * 1000 + 79200000
FROM users u WHERE u.tg_id = -910002 AND NOT EXISTS (SELECT 1 FROM user_posts p WHERE p.author_user_id = u.id AND p.expires_at > CAST(strftime('%s','now') AS INTEGER) * 1000);
INSERT INTO user_posts (author_user_id, community_id, audience, text, created_at, expires_at)
SELECT u.id, NULL, 'public', 'Счёт после первого тайма 3:1. Держимся!', CAST(strftime('%s','now') AS INTEGER) * 1000 - 1800000, CAST(strftime('%s','now') AS INTEGER) * 1000 + 84600000
FROM users u WHERE u.tg_id = -910003 AND NOT EXISTS (SELECT 1 FROM user_posts p WHERE p.author_user_id = u.id AND p.expires_at > CAST(strftime('%s','now') AS INTEGER) * 1000);
INSERT INTO user_posts (author_user_id, community_id, audience, text, created_at, expires_at)
SELECT u.id, c.id, 'public', 'Поле на субботу забронировано: 20:30, Барыс Арена. Ждём всех!', CAST(strftime('%s','now') AS INTEGER) * 1000 - 5400000, CAST(strftime('%s','now') AS INTEGER) * 1000 + 81000000
FROM users u, communities c WHERE u.tg_id = -910001 AND c.tg_chat_id = -910001 AND NOT EXISTS (SELECT 1 FROM user_posts p WHERE p.community_id = c.id AND p.expires_at > CAST(strftime('%s','now') AS INTEGER) * 1000);
-- Кто-то из соигроков уже посмотрел истории.
INSERT OR IGNORE INTO story_views (post_id, user_id, viewed_at)
SELECT p.id, u.id, CAST(strftime('%s','now') AS INTEGER) * 1000 - 600000 FROM user_posts p, users u
WHERE p.expires_at > CAST(strftime('%s','now') AS INTEGER) * 1000 AND p.author_user_id IN (SELECT id FROM users WHERE tg_id BETWEEN -910003 AND -910001)
  AND u.tg_id BETWEEN -910008 AND -910004;

-- Опрос.
INSERT INTO user_posts (author_user_id, community_id, audience, text, created_at)
SELECT u.id, NULL, 'public', 'Во сколько удобнее играть в январе?', 1798009200000 FROM users u WHERE u.tg_id = -910003
  AND NOT EXISTS (SELECT 1 FROM user_posts p WHERE p.author_user_id = u.id AND p.text = 'Во сколько удобнее играть в январе?');
INSERT OR IGNORE INTO post_polls (post_id, options_json)
SELECT p.id, '["19:00","20:30","22:00"]' FROM user_posts p WHERE p.text = 'Во сколько удобнее играть в январе?' AND p.author_user_id = (SELECT id FROM users WHERE tg_id = -910003);
INSERT OR IGNORE INTO poll_votes (post_id, user_id, option, created_at)
SELECT p.id, u.id, (-u.tg_id) % 3, 1798012800000 FROM user_posts p, users u
WHERE p.text = 'Во сколько удобнее играть в январе?' AND p.author_user_id = (SELECT id FROM users WHERE tg_id = -910003) AND u.tg_id BETWEEN -910012 AND -910001;

-- Закреплённый пост команды.
UPDATE user_posts SET pinned_at = 1798012800000
WHERE community_id = (SELECT id FROM communities WHERE tg_chat_id = -910001) AND expires_at IS NULL AND pinned_at IS NULL
  AND text LIKE 'Сбор в субботу в 20:30%' AND NOT EXISTS (SELECT 1 FROM user_posts q WHERE q.community_id = user_posts.community_id AND q.pinned_at IS NOT NULL);
