import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeEach } from 'vitest';

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

const TABLES = ['story_views', 'poll_votes', 'post_polls', 'post_saves', 'team_matches', 'wanted_responses','wanted_ads','match_requests','comment_notices', 'activity', 'user_post_reactions', 'comments', 'media', 'user_posts', 'reports', 'blocks', 'follows', 'join_requests', 'ops_incidents', 'ops_state', 'venues', 'availability_days', 'feed_hidden', 'feed_reactions', 'feed_posts', 'award_votes', 'match_scores', 'player_votes', 'review_submissions', 'match_participants', 'match_reviews', 'skill_assessments', 'bill_lines', 'bills', 'team_assignments', 'signups', 'events', 'memberships', 'users', 'communities'];

beforeEach(async () => {
  // Remove the parent first: started-session guards deliberately prevent deleting its roster.
  // Deferral applies only to this cleanup transaction; all children are gone before commit.
  await env.DB.batch([
    env.DB.prepare('PRAGMA defer_foreign_keys = ON'),
    env.DB.prepare('DELETE FROM events'),
    ...TABLES.filter(t => t !== 'events').map(t => env.DB.prepare(`DELETE FROM ${t}`)),
  ]);
});
