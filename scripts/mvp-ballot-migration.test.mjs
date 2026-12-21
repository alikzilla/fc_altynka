import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

test('0027 keeps the award votes as first places and fans an MVP ballot out by place', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON');
    const directory = new URL('../apps/worker/migrations/', import.meta.url);
    const files = readdirSync(directory).filter(n => /^\d{4}_.*\.sql$/.test(n)).sort();
    for (const file of files.filter(n => n < '0027')) db.exec(readFileSync(new URL(file, directory), 'utf8'));
    const ids = [1, 2, 3, 4, 5];
    const roster = JSON.stringify(ids.map(id => ({ signupId: id, userId: id, name: `P${id}` })));
    const answer = awards => JSON.stringify({ scores: [], gameScore: 7, skipped: false, awards });
    db.exec(`INSERT INTO communities(id,tg_chat_id,title) VALUES(1,-100,'Football');
      INSERT INTO users(id,tg_id,first_name,display_name,created_at) VALUES ${ids.map(id => `(${id},${100 + id},'P${id}','P${id}',1)`).join(',')};
      INSERT INTO memberships(community_id,user_id) VALUES ${ids.map(id => `(1,${id})`).join(',')};
      INSERT INTO events(id,community_id,date,status,created_by,created_at,rating_enabled) VALUES(1,1,'2026-12-10','closed',1,1,1);
      INSERT INTO signups(id,event_id,user_id,seq,created_at) VALUES ${ids.map(id => `(${id},1,${id},${id},1)`).join(',')};
      INSERT INTO match_reviews(event_id,completed_at,completed_by,closes_at,roster_json) VALUES(1,1,1,2,'${roster}');
      INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES
        (1,1,'${answer({ mvp: 2, defender: 3 })}',0,7,1);`);
    db.exec(readFileSync(new URL(files.find(n => n.startsWith('0027')), directory), 'utf8'));
    const rows = author => db.prepare('SELECT award, place, recipient_id AS r FROM award_votes WHERE author_id = ? ORDER BY award, place').all(author).map(r => ({ ...r }));
    assert.deepEqual(rows(1), [{ award: 'defender', place: 1, r: 3 }, { award: 'mvp', place: 1, r: 2 }]);
    db.exec(`INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES
      (1,2,'${answer({ mvp: [4, 1, 3], forward: 5 })}',0,7,1), (1,3,'${answer({ mvp: 4 })}',0,7,1)`);
    assert.deepEqual(rows(2), [{ award: 'forward', place: 1, r: 5 }, { award: 'mvp', place: 1, r: 4 }, { award: 'mvp', place: 2, r: 1 }, { award: 'mvp', place: 3, r: 3 }]);
    assert.deepEqual(rows(3), [{ award: 'mvp', place: 1, r: 4 }]);
    // One player twice on a ballot, a fourth place, a ranked position award and a self vote are refused.
    for (const awards of [{ mvp: [1, 1] }, { mvp: [1, 2, 3, 5] }, { forward: [1, 2] }, { mvp: [4, 5] }]) {
      assert.throws(() => db.exec(`INSERT INTO review_submissions(event_id,user_id,payload_json,skipped,game_score,created_at) VALUES(1,4,'${answer(awards)}',0,7,1)`));
    }
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { db.close(); }
});
