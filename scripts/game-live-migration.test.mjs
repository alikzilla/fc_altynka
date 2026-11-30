import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('0026 adds an empty live score to existing matches', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const directory = new URL('../apps/worker/migrations/', import.meta.url);
    const files = readdirSync(directory).filter(n => /^\d{4}_.*\.sql$/.test(n)).sort();
    for (const file of files.filter(n => n < '0026')) db.exec(readFileSync(new URL(file, directory), 'utf8'));
    db.exec(`INSERT INTO communities(id,tg_chat_id,title) VALUES(1,-100,'Football');
      INSERT INTO users(id,tg_id,first_name,display_name,created_at) VALUES(1,101,'P1','P1',1);
      INSERT INTO memberships(community_id,user_id) VALUES(1,1);
      INSERT INTO events(id,community_id,date,status,created_by,created_at,protocol_version,started_at,game_state_json,game_timer_json)
        VALUES(1,1,'2026-11-30','scheduled',1,1,1,1,'{}','{"gameSequence":1,"updatedAt":1,"reset":true}');`);
    db.exec(readFileSync(new URL(files.find(n => n.startsWith('0026')), directory), 'utf8'));
    assert.deepEqual({ ...db.prepare('SELECT game_live_json, game_timer_json FROM events WHERE id = 1').get() },
      { game_live_json: null, game_timer_json: '{"gameSequence":1,"updatedAt":1,"reset":true}' });
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
