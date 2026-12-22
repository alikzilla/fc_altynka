import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('0030 fills the lowest and the highest rating from the existing votes and keeps them up to date', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const directory = new URL('../apps/worker/migrations/', import.meta.url);
    const files = readdirSync(directory).filter(n => /^\d{4}_.*\.sql$/.test(n)).sort();
    for (const file of files.filter(n => n < '0030')) db.exec(readFileSync(new URL(file, directory), 'utf8'));
    const ids = [1, 2, 3, 4, 5];
    const roster = JSON.stringify(ids.map(id => ({ signupId: id, userId: id, name: `P${id}` })));
    const vote = scores => JSON.stringify({ scores: Object.entries(scores).map(([userId, score]) => ({ userId: Number(userId), score })), gameScore: null, skipped: false });
    db.exec(`INSERT INTO communities(id,tg_chat_id,title) VALUES(1,-100,'Football');
      INSERT INTO users(id,tg_id,first_name,display_name,created_at) VALUES ${ids.map(id => `(${id},${100 + id},'P${id}','P${id}',1)`).join(',')};
      INSERT INTO memberships(community_id,user_id) VALUES ${ids.map(id => `(1,${id})`).join(',')};
      INSERT INTO events(id,community_id,date,status,created_by,created_at,rating_enabled) VALUES(1,1,'2026-11-06','closed',1,1,1);
      INSERT INTO signups(id,event_id,user_id,seq,created_at) VALUES ${ids.map(id => `(${id},1,${id},${id},1)`).join(',')};
      INSERT INTO match_reviews(event_id,completed_at,completed_by,closes_at,roster_json) VALUES(1,1,1,2,'${roster}');
      INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES
        (1,1,'${vote({ 2: 7, 3: 5 })}',0,NULL,1),(1,3,'${vote({ 2: 9 })}',0,NULL,1),(1,4,'${vote({ 2: 4 })}',0,NULL,1);`);
    db.exec(readFileSync(new URL(files.find(n => n.startsWith('0030')), directory), 'utf8'));
    const rows = () => db.prepare('SELECT user_id, total, votes, min_score, max_score FROM match_scores ORDER BY user_id').all().map(r => ({ ...r }));
    assert.deepEqual(rows(), [
      { user_id: 2, total: 20, votes: 3, min_score: 4, max_score: 9 },
      { user_id: 3, total: 5, votes: 1, min_score: 5, max_score: 5 },
    ]);
    db.exec(`INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES
      (1,5,'${vote({ 2: 10, 3: 2 })}',0,NULL,1),(1,2,'${vote({ 3: 8 })}',0,NULL,1)`);
    assert.deepEqual(rows(), [
      { user_id: 2, total: 30, votes: 4, min_score: 4, max_score: 10 },
      { user_id: 3, total: 15, votes: 3, min_score: 2, max_score: 8 },
    ]);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
