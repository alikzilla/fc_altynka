-- Кто записал участника на матч («Добавить» → «Участника группы»); NULL — записался сам.
ALTER TABLE `signups` ADD `added_by` integer REFERENCES users(id);
