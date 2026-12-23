import type { FeedDraft } from '@altynka/core';
import { postPeople } from '../../src/domain/feed';

const draft = (o: Partial<FeedDraft>): FeedDraft => ({ kind: 'winner', slot: 's', variant: 0, text: '', highlights: [], userId: null, teamColor: null, ...o });
const roster = [{ userId: 7, name: 'Дамир' }, { userId: 9, name: 'Алихан' }, { userId: null, name: 'Гость Серик' }];

test('a post names its hero, the highlighted players of the roster and the ceremony winners', () => {
  expect(postPeople(draft({ userId: 7, highlights: ['Дамир', 'Синие', 'Алихан'] }), roster)).toEqual([7, 9]);
  expect(postPeople(draft({ payload: [{ award: 'mvp', userId: 9, title: '', text: '', votes: 3, stats: null, sharedWith: [11] }] }), roster)).toEqual([9, 11]);
  expect(postPeople(draft({ highlights: ['7 ноября'] }), [])).toEqual([]);
});

test('a guest without a profile is marked with 0, which keeps the post from strangers', () => {
  expect(postPeople(draft({ highlights: ['Гость Серик', 'Дамир'] }), roster)).toEqual([0, 7]);
});
