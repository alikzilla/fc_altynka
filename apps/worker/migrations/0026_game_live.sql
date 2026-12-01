-- Живой счёт текущей игры: JSON с карточками голов до записи результата. NULL — счёт не вели.
ALTER TABLE events ADD COLUMN game_live_json TEXT;
