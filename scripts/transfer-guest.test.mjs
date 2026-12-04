import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conflictQuery, guestQuery, transferSql, userQuery } from './transfer-guest.mjs';

function database() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  const directory = new URL('../apps/worker/migrations/', import.meta.url);
  for (const file of readdirSync(directory).filter(n => /^\d{4}_.*\.sql$/.test(n)).sort()) db.exec(readFileSync(new URL(file, directory), 'utf8'));
  const roster = [
    { signupId: 1, userId: 1, name: 'Организатор', teamIndex: 0 },
    { signupId: 2, userId: null, name: 'Бауыржан Нуржанов', teamIndex: 1 },
  ];
  const state = { teamCount: 2, roster, initialPair: [0, 1], currentPair: [0, 1], receipts: [], finishParticipants: null,
    games: [{ score: [1, 2], scorers: [{ signupId: 1, goals: 1 }, { signupId: 2, goals: 2 }], assists: [] }] };
  db.exec(`INSERT INTO communities(id,tg_chat_id,title) VALUES(1,-100,'Football');
    INSERT INTO users(id,tg_id,first_name,username,display_name,created_at) VALUES(1,101,'Org','org','Организатор',1),(2,102,'Бауыржан','baaukaaa','Бауыржан',1);
    INSERT INTO memberships(community_id,user_id) VALUES(1,1),(1,2);
    INSERT INTO events(id,community_id,date,status,created_by,created_at) VALUES(7,1,'2026-11-22','scheduled',1,1);
    INSERT INTO signups(id,event_id,user_id,seq,created_at) VALUES(1,7,1,1,1);
    INSERT INTO signups(id,event_id,guest_name,invited_by,guest_level,seq,created_at) VALUES(2,7,'Бауыржан Нуржанов',1,6,2,1);
    INSERT INTO team_assignments(signup_id,event_id,team_index) VALUES(1,7,0),(2,7,1);
    UPDATE events SET protocol_version=1, started_at=10, completed_at=20, status='completed', game_state_json='${JSON.stringify(state)}' WHERE id=7;
    INSERT INTO match_reviews(event_id,completed_at,completed_by,closes_at,roster_json) VALUES(7,20,1,30,'${JSON.stringify(roster)}');`);
  return db;
}

test('lookups find the player by @username and the guest by part of the name', () => {
  const db = database();
  try {
    assert.deepEqual(db.prepare(userQuery('@BAAUKAAA')).all().map(r => r.id), [2]);
    assert.deepEqual(db.prepare(guestQuery('Нуржанов')).all().map(r => [r.signupId, r.eventId, r.date]), [[2, 7, '2026-11-22']]);
    assert.deepEqual(db.prepare(guestQuery('Нуржанов', 8)).all(), []);
    assert.deepEqual({ ...db.prepare(conflictQuery({ userId: 2, eventId: 7, communityId: 1 })).get() }, { alreadySigned: 0, alreadyParticipant: 0, member: 1 });
  } finally { db.close(); }
});

test('the guest signup, protocol and review roster move to the player; the roster lock comes back', () => {
  const db = database();
  try {
    db.exec(transferSql({ userId: 2, signupId: 2, eventId: 7, name: "Бауыржан O'Neil" }));
    assert.deepEqual({ ...db.prepare('SELECT user_id, guest_name, invited_by, guest_level FROM signups WHERE id = 2').get() },
      { user_id: 2, guest_name: null, invited_by: null, guest_level: null });
    const state = JSON.parse(db.prepare('SELECT game_state_json AS s FROM events WHERE id = 7').get().s);
    assert.deepEqual(state.roster[1], { signupId: 2, userId: 2, name: "Бауыржан O'Neil", teamIndex: 1 });
    assert.deepEqual(state.roster[0], { signupId: 1, userId: 1, name: 'Организатор', teamIndex: 0 });
    assert.deepEqual(state.games[0].scorers, [{ signupId: 1, goals: 1 }, { signupId: 2, goals: 2 }]);
    assert.deepEqual(JSON.parse(db.prepare('SELECT roster_json AS r FROM match_reviews WHERE event_id = 7').get().r)[1],
      { signupId: 2, userId: 2, name: "Бауыржан O'Neil", teamIndex: 1 });
    assert.deepEqual({ ...db.prepare('SELECT user_id, name FROM match_participants WHERE signup_id = 2').get() }, { user_id: 2, name: "Бауыржан O'Neil" });
    assert.throws(() => db.exec('UPDATE signups SET seq = 5 WHERE id = 2'), /game_roster_locked/);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(db.prepare(conflictQuery({ userId: 2, eventId: 7, communityId: 1 })).get().alreadySigned, 1);
  } finally { db.close(); }
});
