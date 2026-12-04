// Перенос гостевой записи на зарегистрированного игрока: гость играл матч до входа в мини-апп, потом вошёл
// под своим Telegram, и его голы, передачи и игры должны попасть в профиль.
//
//   node scripts/transfer-guest.mjs --username baaukaaa --guest "Бауыржан Нуржанов" [--event 123] [--apply]
//
// Без --apply только ищет и печатает SQL. Ищет в продовой D1 ровно одного пользователя по @username и ровно одну
// гостевую запись по имени гостя (часть имени, без учёта регистра латиницы); иначе останавливается.
// Перед --apply снимите `pnpm backup`. Что меняется — в transferSql.
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DATABASE = 'fc-altynka';

const quote = value => `'${String(value).replaceAll("'", "''")}'`;
const int = value => { if (!Number.isSafeInteger(value)) throw new Error(`не целое число: ${value}`); return value; };

/** Защита состава после «Начать встречу» (миграция 0011); на время переноса снимается и ставится обратно. */
const SIGNUPS_UPDATE_LOCK = `CREATE TRIGGER game_signups_update_locked BEFORE UPDATE ON signups
WHEN EXISTS (SELECT 1 FROM events WHERE id IN (OLD.event_id,NEW.event_id) AND protocol_version = 1 AND started_at IS NOT NULL)
BEGIN SELECT RAISE(ABORT, 'game_roster_locked'); END;`;

export function userQuery(username) {
  return `SELECT id, display_name AS name, username, deleted_at AS deletedAt FROM users
WHERE lower(username) = lower(${quote(username.replace(/^@/, ''))}) AND deleted_at IS NULL`;
}

export function guestQuery(guest, eventId) {
  return `SELECT s.id AS signupId, s.event_id AS eventId, s.guest_name AS guestName, s.invited_by AS invitedBy,
  e.date, e.community_id AS communityId, e.status, e.started_at IS NOT NULL AS started
FROM signups s JOIN events e ON e.id = s.event_id
WHERE s.user_id IS NULL AND s.left_at IS NULL AND s.guest_name LIKE ${quote(`%${guest}%`)}
${eventId === undefined ? '' : `AND s.event_id = ${int(eventId)}`}
ORDER BY e.date DESC`;
}

/** Мешает ли что-то переносу: игрок уже записан в этот матч или не состоит в группе матча. */
export function conflictQuery({ userId, eventId, communityId }) {
  return `SELECT
  (SELECT count(*) FROM signups WHERE event_id = ${int(eventId)} AND user_id = ${int(userId)}) AS alreadySigned,
  (SELECT count(*) FROM match_participants WHERE event_id = ${int(eventId)} AND user_id = ${int(userId)}) AS alreadyParticipant,
  (SELECT count(*) FROM memberships WHERE community_id = ${int(communityId)} AND user_id = ${int(userId)} AND active = 1) AS member`;
}

/**
 * Одна гостевая запись становится записью игрока. Голы и передачи в протоколе привязаны к signupId, поэтому
 * достаточно вписать userId в те места, где профиль ищет игрока:
 * - signups: запись игрока вместо гостя (снимается защита состава начатой встречи и ставится обратно);
 * - events.game_state_json: строка состава в протоколе — отсюда статистика профиля и таблица лидеров;
 * - match_reviews.roster_json и match_participants: снимок состава для оценок и наград.
 * Счёт за поле не трогаем: гость уже посчитан на пригласившего, деньги сданы.
 */
export function transferSql({ userId, signupId, eventId, name }) {
  const [u, s, e, n] = [int(userId), int(signupId), int(eventId), quote(name)];
  const at = (json, root) => `(SELECT key FROM json_each(${json}, '${root}') WHERE json_extract(value, '$.signupId') = ${s})`;
  const has = (json, root) => `EXISTS (SELECT 1 FROM json_each(${json}, '${root}') WHERE json_extract(value, '$.signupId') = ${s})`;
  return `DROP TRIGGER game_signups_update_locked;
UPDATE signups SET user_id = ${u}, guest_name = NULL, guest_level = NULL, invited_by = NULL
  WHERE id = ${s} AND event_id = ${e} AND user_id IS NULL;
${SIGNUPS_UPDATE_LOCK}
UPDATE events SET game_state_json = json_set(game_state_json,
    '$.roster[' || ${at('game_state_json', '$.roster')} || '].userId', ${u},
    '$.roster[' || ${at('game_state_json', '$.roster')} || '].name', ${n})
  WHERE id = ${e} AND game_state_json IS NOT NULL AND ${has('game_state_json', '$.roster')};
UPDATE match_reviews SET roster_json = json_set(roster_json,
    '$[' || ${at('roster_json', '$')} || '].userId', ${u},
    '$[' || ${at('roster_json', '$')} || '].name', ${n})
  WHERE event_id = ${e} AND ${has('roster_json', '$')};
UPDATE match_participants SET user_id = ${u}, name = ${n} WHERE event_id = ${e} AND signup_id = ${s};
`;
}

function args(argv) {
  const out = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--username') out.username = argv[++i];
    else if (a === '--guest') out.guest = argv[++i];
    else if (a === '--event') out.eventId = Number(argv[++i]);
    else throw new Error(`неизвестный аргумент ${a}`);
  }
  if (!out.username || !out.guest) throw new Error('нужны --username и --guest');
  return out;
}

export async function run(argv, { exec = promisify(execFile), log = console.log } = {}) {
  const opts = args(argv);
  const wrangler = ['--filter', '@altynka/worker', 'exec', 'wrangler', 'd1', 'execute', DATABASE, '--remote'];
  const query = async sql => {
    const { stdout } = await exec('pnpm', [...wrangler, '--json', `--command=${sql}`], { cwd: ROOT, maxBuffer: 16 * 1024 * 1024 });
    return JSON.parse(stdout.slice(stdout.indexOf('[')))[0].results;
  };
  const users = await query(userQuery(opts.username));
  if (users.length !== 1) throw new Error(`пользователей @${opts.username}: ${users.length}, нужен ровно один`);
  const guests = await query(guestQuery(opts.guest, opts.eventId));
  for (const g of guests) log(`гость: запись ${g.signupId}, матч ${g.eventId} от ${g.date} (${g.status}), «${g.guestName}»`);
  if (guests.length !== 1) throw new Error(`гостевых записей «${opts.guest}»: ${guests.length}, нужна ровно одна (уточните --event)`);
  const [user] = users, [guest] = guests;
  const [conflict] = await query(conflictQuery({ userId: user.id, eventId: guest.eventId, communityId: guest.communityId }));
  if (conflict.alreadySigned || conflict.alreadyParticipant) throw new Error(`@${user.username} уже записан в матч ${guest.eventId}`);
  if (!conflict.member) throw new Error(`@${user.username} не состоит в группе матча ${guest.eventId}: в таблице лидеров группы его не будет`);
  const sql = transferSql({ userId: user.id, signupId: guest.signupId, eventId: guest.eventId, name: user.name });
  log(`игрок: ${user.id} «${user.name}» (@${user.username})\n\n${sql}`);
  if (!opts.apply) { log('Пробный запуск. Сначала pnpm backup, затем повторите с --apply.'); return; }
  const dir = await mkdtemp(join(tmpdir(), 'transfer-guest-'));
  try {
    const file = join(dir, 'transfer.sql');
    await writeFile(file, sql);
    await exec('pnpm', [...wrangler, `--file=${file}`, '--yes'], { cwd: ROOT, maxBuffer: 16 * 1024 * 1024 });
  } finally { await rm(dir, { recursive: true, force: true }); }
  log('Готово.');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2)).catch(error => { console.error(error.message); process.exit(1); });
}
