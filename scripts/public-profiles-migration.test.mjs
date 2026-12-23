import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('0031 opens nothing: existing profiles stay with their groups, teams stay closed, old posts have no people', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const directory = new URL('../apps/worker/migrations/', import.meta.url);
    const files = readdirSync(directory).filter(n => /^\d{4}_.*\.sql$/.test(n)).sort();
    for (const file of files.filter(n => n < '0031')) db.exec(readFileSync(new URL(file, directory), 'utf8'));
    db.exec(`INSERT INTO communities(id,tg_chat_id,title) VALUES(1,-100,'Football');
      INSERT INTO users(id,tg_id,first_name,display_name,created_at) VALUES(1,101,'P1','P1',1),(2,102,'P2','P2',1);
      INSERT INTO memberships(community_id,user_id) VALUES(1,1),(1,2);
      INSERT INTO events(id,community_id,date,status,created_by,created_at) VALUES(1,1,'2026-11-06','closed',1,1);
      INSERT INTO feed_posts(community_id,event_id,kind,slot,variant,text,created_at) VALUES(1,1,'winner','winner',0,'Победа',1);`);
    db.exec(readFileSync(new URL(files.find(n => n.startsWith('0031')), directory), 'utf8'));
    assert.deepEqual(db.prepare('SELECT DISTINCT profile_visibility, moderation_hidden FROM users').all().map(r => ({ ...r })), [{ profile_visibility: 'groups', moderation_hidden: 0 }]);
    assert.deepEqual({ ...db.prepare('SELECT public, moderation_hidden FROM communities').get() }, { public: 0, moderation_hidden: 0 });
    assert.equal(db.prepare('SELECT people_json FROM feed_posts').get().people_json, null);
    db.exec(`INSERT INTO follows(follower_id,target_kind,target_id,created_at) VALUES(1,'user',2,1);
      INSERT INTO blocks(blocker_id,blocked_id,created_at) VALUES(2,1,1);
      INSERT INTO reports(reporter_id,target_kind,target_id,reason,created_at) VALUES(1,'user',2,'spam',1);`);
    // One open report per person and object; a resolved one does not stop a new report.
    assert.throws(() => db.exec(`INSERT INTO reports(reporter_id,target_kind,target_id,reason,created_at) VALUES(1,'user',2,'abuse',2)`));
    db.exec(`UPDATE reports SET status='dismissed'; INSERT INTO reports(reporter_id,target_kind,target_id,reason,created_at) VALUES(1,'user',2,'abuse',2)`);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
