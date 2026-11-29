import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('0025 totals the existing votes per player and match and keeps the totals up to date', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const directory = new URL('../apps/worker/migrations/', import.meta.url);
    const files = readdirSync(directory).filter(n => /^\d{4}_.*\.sql$/.test(n)).sort();
    for (const file of files.filter(n => n < '0025')) db.exec(readFileSync(new URL(file, directory), 'utf8'));
    const roster = JSON.stringify([1, 2, 3].map(id => ({ signupId: id, userId: id, name: `P${id}` })));
    const vote = (author, scores) => JSON.stringify({ scores: Object.entries(scores).map(([userId, score]) => ({ userId: Number(userId), score })), gameScore: null, skipped: false });
    db.exec(`INSERT INTO communities(id,tg_chat_id,title) VALUES(1,-100,'Football');
      INSERT INTO users(id,tg_id,first_name,display_name,created_at) VALUES(1,101,'P1','P1',1),(2,102,'P2','P2',1),(3,103,'P3','P3',1);
      INSERT INTO memberships(community_id,user_id) VALUES(1,1),(1,2),(1,3);
      INSERT INTO events(id,community_id,date,status,created_by,created_at,rating_enabled) VALUES(1,1,'2026-11-06','closed',1,1,1);
      INSERT INTO signups(id,event_id,user_id,seq,created_at) VALUES(1,1,1,1,1),(2,1,2,2,1),(3,1,3,3,1);
      INSERT INTO match_reviews(event_id,completed_at,completed_by,closes_at,roster_json) VALUES(1,1,1,2,'${roster}');
      INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES
        (1,1,'${vote(1, { 2: 7, 3: 5 })}',0,NULL,1),(1,3,'${vote(3, { 2: 9 })}',0,NULL,1);`);
    db.exec(readFileSync(new URL(files.find(n => n.startsWith('0025')), directory), 'utf8'));
    const totals = () => db.prepare('SELECT user_id, total, votes FROM match_scores ORDER BY user_id').all().map(r => ({ ...r }));
    assert.deepEqual(totals(), [{ user_id: 2, total: 16, votes: 2 }, { user_id: 3, total: 5, votes: 1 }]);
    db.exec(`INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES(1,2,'${vote(2, { 3: 10 })}',0,NULL,1)`);
    assert.deepEqual(totals(), [{ user_id: 2, total: 16, votes: 2 }, { user_id: 3, total: 15, votes: 2 }]);
    assert.deepEqual(db.prepare('SELECT DISTINCT reigning_mvp FROM memberships').all().map(r => r.reigning_mvp), [0]);
    assert.equal(db.prepare('SELECT crown_closes_at FROM communities').get().crown_closes_at, null);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
