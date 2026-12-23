-- «Найти игру» на staging (после seed.sql): города команд и игроков, открытые матчи с местами, объявления «ищу».
-- Повторный запуск ничего не дублирует. Даты — конец декабря 2026 и начало января 2027: обнови, когда пройдут.
UPDATE communities SET city = CASE tg_chat_id WHEN -910001 THEN 'Алматы' WHEN -910002 THEN 'Алматы' WHEN -910003 THEN 'Астана' WHEN -910004 THEN 'Алматы' WHEN -910005 THEN 'Алматы' END
  WHERE tg_chat_id BETWEEN -910005 AND -910001;
UPDATE users SET city = CASE WHEN tg_id BETWEEN -910015 AND -910011 THEN 'Астана' ELSE 'Алматы' END WHERE tg_id BETWEEN -910025 AND -910001;

-- Открытые матчи: сбор идёт, не хватает 2–3 человек.
INSERT INTO events (community_id, date, start_time, duration_hours, place, status, base_limit, open_spots, created_by, created_at)
  SELECT c.id, v.date, v.time, 2, v.place, 'collecting', 14, v.spots, u.id, 1766400000000
  FROM (SELECT -910001 AS chat, -910001 AS org, '2026-12-27' AS date, '20:00' AS time, 'Школа Аксай, ул. Тимирязева' AS place, 2 AS spots
    UNION ALL SELECT -910002, -910006, '2026-12-28', '21:00', 'Манеж «Достык»', 3
    UNION ALL SELECT -910003, -910011, '2026-12-29', '19:30', 'Футбольный центр «Сарыарка»', 2
    UNION ALL SELECT -910004, -910016, '2027-01-03', '18:00', 'Стадион «Динамо», малое поле', 1) v
  JOIN communities c ON c.tg_chat_id = v.chat JOIN users u ON u.tg_id = v.org
  WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.community_id = c.id AND e.date = v.date);
INSERT OR IGNORE INTO signups (event_id, user_id, seq, created_at)
  SELECT e.id, m.user_id, row_number() OVER (PARTITION BY e.id ORDER BY m.user_id), 1766400000000
  FROM events e JOIN communities c ON c.id = e.community_id AND c.tg_chat_id BETWEEN -910004 AND -910001
  JOIN memberships m ON m.community_id = c.id AND m.active = 1
  WHERE e.open_spots IS NOT NULL AND e.date >= '2026-12-27'
    AND NOT EXISTS (SELECT 1 FROM signups s WHERE s.event_id = e.id);

-- Объявления: две команды ищут игроков, двое игроков ищут команду.
INSERT INTO wanted_ads (kind, author_user_id, community_id, city, position, text, created_at, expires_at)
  SELECT v.kind, u.id, c.id, v.city, v.position, v.text, 1766400000000, 1767609600000
  FROM (SELECT 'team' AS kind, -910001 AS author, -910001 AS chat, 'Алматы' AS city, 'goalkeeper' AS position, 'Играем по субботам в 20:00 на Аксае. Нужен постоянный вратарь, уровень любительский, скидываемся за поле.' AS text
    UNION ALL SELECT 'team', -910011, -910003, 'Астана', 'defender', 'Ищем двух защитников на зиму, манеж по вторникам и четвергам в 19:30.'
    UNION ALL SELECT 'player', -910022, NULL, 'Алматы', 'midfielder', 'Полузащитник, 27 лет, играю 10 лет. Свободен в будни после 19:00 и по выходным.'
    UNION ALL SELECT 'player', -910024, NULL, 'Алматы', NULL, 'Ищу команду для игр по воскресеньям, могу на любой позиции.') v
  JOIN users u ON u.tg_id = v.author LEFT JOIN communities c ON c.tg_chat_id = v.chat
  WHERE NOT EXISTS (SELECT 1 FROM wanted_ads w WHERE w.author_user_id = u.id AND w.text = v.text);
