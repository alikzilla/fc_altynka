import { describe, expect, it } from 'vitest';
import { routeForStartParam } from '../src/lib/startParam';
import { parsePostParam } from '../src/screens/Post';
import { ago, toggled } from '../src/lib/feedPosts';

describe('own posts', () => {
  it('opens a discussion from a link in a DM or a shared post', () => {
    expect(routeForStartParam('s12')).toBe('/post/12');
    expect(routeForStartParam('n34')).toBe('/post/m34');
    expect(routeForStartParam('s0')).toBe('/');
    expect(routeForStartParam('sx')).toBe('/');
  });

  it('reads the post address', () => {
    expect(parsePostParam('12')).toEqual({ source: 'user', id: 12 });
    expect(parsePostParam('m34')).toEqual({ source: 'match', id: 34 });
    expect(parsePostParam('m')).toBeNull();
    expect(parsePostParam('0')).toBeNull();
    expect(parsePostParam('x1')).toBeNull();
  });

  it('shows how fresh a post or a comment is', () => {
    const now = Date.parse('2026-11-09T09:00:00Z');
    expect(ago(now - 20_000, now)).toBe('только что');
    expect(ago(now - 5 * 60_000, now)).toBe('5 мин');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3 ч');
    expect(ago(now - 26 * 3_600_000, now)).toBe('Вчера');
  });

  it('toggles a reaction like the match posts do', () => {
    const base = { reactions: { fire: 1, good: 0, bad: 0 }, myReaction: 'fire' as const };
    expect(toggled(base, 'fire')).toEqual({ reactions: { fire: 0, good: 0, bad: 0 }, myReaction: null });
    expect(toggled(base, 'good')).toEqual({ reactions: { fire: 0, good: 1, bad: 0 }, myReaction: 'good' });
  });
});
