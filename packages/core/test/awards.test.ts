import { describe, expect, it } from 'vitest';
import { AWARDS, AWARD_LABEL, AWARD_QUESTION, AWARD_SHORT_LABEL, awardWinners, emptyAwardCounts, mvpBallot, mvpBallotSize, mvpQuestion, normalizeAwardPicks, pickedUserIds, pointsWord, validMvpBallot } from '../src/awards';

const avg = (rows: [number, number][]) => new Map(rows);

describe('match awards', () => {
  it('gives the award to the player with most votes', () => {
    expect(awardWinners([{ award: 'mvp', userId: 1, votes: 4 }, { award: 'mvp', userId: 2, votes: 2 }], avg([])).mvp)
      .toEqual({ winners: [1], votes: 4, points: 60, contenders: [{ userId: 2, points: 30, place: 2 }] });
  });
  it('breaks a tie by the higher match average', () => {
    const r = awardWinners([{ award: 'defender', userId: 1, votes: 3 }, { award: 'defender', userId: 2, votes: 3 }], avg([[1, 7.5], [2, 8]]));
    expect(r.defender).toEqual({ winners: [2], votes: 3 });
  });
  it('shares the award when votes and averages are equal, winners sorted by id', () => {
    const r = awardWinners([{ award: 'forward', userId: 5, votes: 3 }, { award: 'forward', userId: 2, votes: 3 }], avg([[5, 8], [2, 8]]));
    expect(r.forward).toEqual({ winners: [2, 5], votes: 3 });
  });
  it('a player without ratings loses the tie to a rated one', () => {
    const r = awardWinners([{ award: 'mvp', userId: 1, votes: 2 }, { award: 'mvp', userId: 2, votes: 2 }], avg([[2, 4]]));
    expect(r.mvp).toEqual({ winners: [2], votes: 2, points: 30, contenders: [{ userId: 1, points: 30, place: 2 }] });
  });
  it('two unrated players on equal votes share', () => {
    expect(awardWinners([{ award: 'mvp', userId: 1, votes: 2 }, { award: 'mvp', userId: 2, votes: 2 }], avg([])).mvp?.winners).toEqual([1, 2]);
  });
  it('gives nothing below two votes and returns every key', () => {
    const r = awardWinners([{ award: 'goalkeeper', userId: 1, votes: 1 }], avg([]));
    expect(r).toEqual({ mvp: null, forward: null, midfielder: null, defender: null, goalkeeper: null });
  });
  it('a lower-voted player with a better average does not win', () => {
    const r = awardWinners([{ award: 'mvp', userId: 1, votes: 3 }, { award: 'mvp', userId: 2, votes: 2 }], avg([[1, 5], [2, 9]]));
    expect(r.mvp).toEqual({ winners: [1], votes: 3, points: 45, contenders: [{ userId: 2, points: 30, place: 2 }] });
  });
  it('normalizes picks to AWARDS order and drops an empty object', () => {
    expect(JSON.stringify(normalizeAwardPicks({ goalkeeper: 3, mvp: 2 }))).toBe('{"mvp":2,"goalkeeper":3}');
    expect(normalizeAwardPicks({})).toBeUndefined();
    expect(normalizeAwardPicks(undefined)).toBeUndefined();
  });
  it('has a label, a short label and a question for each award, and zero counts', () => {
    for (const key of AWARDS) expect([AWARD_LABEL[key], AWARD_SHORT_LABEL[key], AWARD_QUESTION[key]].every(Boolean)).toBe(true);
    expect(AWARD_LABEL.defender).toBe('Лучший защитник');
    expect(AWARD_QUESTION.defender).toBe('Кто лучше всех сыграл в обороне?');
    expect(emptyAwardCounts()).toEqual({ mvp: 0, forward: 0, midfielder: 0, defender: 0, goalkeeper: 0 });
  });
});

describe('MVP ballot (Ballon d\'Or style)', () => {
  const mvp = (userId: number, place: number, votes = 1) => ({ award: 'mvp' as const, userId, place, votes });
  it('places give 15, 12 and 10 points', () => {
    const r = awardWinners([mvp(1, 1, 2), mvp(2, 2, 2), mvp(3, 3, 2)], avg([]));
    expect(r.mvp).toEqual({ winners: [1], votes: 2, points: 30, contenders: [{ userId: 2, points: 24, place: 2 }, { userId: 3, points: 20, place: 3 }] });
  });
  it('a player ranked high by many beats one ranked first by a few', () => {
    // 1: first on two ballots = 30; 2: second on three ballots = 36.
    const r = awardWinners([mvp(1, 1, 2), mvp(2, 2, 3)], avg([[1, 9]]));
    expect(r.mvp).toEqual({ winners: [2], votes: 3, points: 36, contenders: [{ userId: 1, points: 30, place: 2 }] });
  });
  it('equal points go to the one with more first places, then second places', () => {
    // 1: 15 * 2 + 12 * 2 = 54 with two first places; 3: 12 * 2 + 10 * 3 = 54 with none, and a better average.
    const tallies = [mvp(1, 1, 2), mvp(1, 2, 2), mvp(3, 2, 2), mvp(3, 3, 3)];
    expect(awardWinners(tallies, avg([[3, 10]])).mvp?.winners).toEqual([1]);
    // 4: 12 * 5 = 60; 5: 10 * 6 = 60 — more second places wins.
    expect(awardWinners([mvp(4, 2, 5), mvp(5, 3, 6)], avg([[5, 10]])).mvp?.winners).toEqual([4]);
  });
  it('after the places the match average decides, then the award is shared', () => {
    const tallies = [mvp(1, 1), mvp(1, 3), mvp(2, 1), mvp(2, 3)];
    expect(awardWinners(tallies, avg([[1, 7], [2, 8]])).mvp).toEqual({ winners: [2], votes: 2, points: 25, contenders: [{ userId: 1, points: 25, place: 2 }] });
    expect(awardWinners(tallies, avg([[1, 8], [2, 8]])).mvp?.winners).toEqual([1, 2]);
  });
  it('the winner must be named on at least two ballots, whatever the points', () => {
    expect(awardWinners([mvp(1, 1), mvp(2, 3)], avg([])).mvp).toBeNull();
  });
  it('the podium shows the next two by the same order, with points only', () => {
    // 1: 45; 2: 36; 3: 15 + 10 = 25; 4: 24 (only second places) stays out; 5: 10.
    const r = awardWinners([mvp(1, 1, 3), mvp(2, 2, 3), mvp(3, 1), mvp(3, 3), mvp(4, 2, 2), mvp(5, 3)], avg([]));
    expect(r.mvp).toEqual({ winners: [1], votes: 3, points: 45, contenders: [{ userId: 2, points: 36, place: 2 }, { userId: 3, points: 25, place: 3 }] });
  });
  it('a shared MVP leaves room for one contender, three equal winners for none', () => {
    const two = awardWinners([mvp(1, 1, 2), mvp(2, 1, 2), mvp(3, 2), mvp(4, 3)], avg([]));
    expect(two.mvp).toEqual({ winners: [1, 2], votes: 2, points: 30, contenders: [{ userId: 3, points: 12, place: 3 }] });
    const three = awardWinners([mvp(1, 1, 2), mvp(2, 1, 2), mvp(3, 1, 2), mvp(4, 3)], avg([]));
    expect(three.mvp).toEqual({ winners: [1, 2, 3], votes: 2, points: 30 });
  });
  it('contenders fully equal on the last podium place are all shown', () => {
    const r = awardWinners([mvp(1, 1, 2), mvp(2, 2, 2), mvp(3, 3), mvp(4, 3), mvp(5, 3)], avg([[3, 6], [4, 6], [5, 5]]));
    expect(r.mvp?.contenders).toEqual([{ userId: 2, points: 24, place: 2 }, { userId: 3, points: 10, place: 3 }, { userId: 4, points: 10, place: 3 }]);
  });
  it('equal points split by first places are separate places, as the order shows', () => {
    // 2: 15 * 2 = 30 with two first places; 3: 10 * 3 = 30 with none.
    const r = awardWinners([mvp(1, 1, 3), mvp(2, 1, 2), mvp(3, 3, 3)], avg([]));
    expect(r.mvp?.contenders).toEqual([{ userId: 2, points: 30, place: 2 }, { userId: 3, points: 30, place: 3 }]);
  });
  it('no contenders when nobody else scored, and none when the MVP is not awarded', () => {
    expect(awardWinners([mvp(1, 1, 2)], avg([])).mvp).toEqual({ winners: [1], votes: 2, points: 30 });
    expect(awardWinners([mvp(1, 1), mvp(2, 2)], avg([])).mvp).toBeNull();
  });
  it('position awards never carry contenders', () => {
    expect(awardWinners([{ award: 'forward', userId: 1, votes: 3 }, { award: 'forward', userId: 2, votes: 2 }], avg([])).forward).toEqual({ winners: [1], votes: 3 });
  });
  it('ignores places a position award cannot have', () => {
    expect(awardWinners([{ award: 'forward', userId: 1, votes: 2, place: 2 }], avg([])).forward).toBeNull();
  });
  it('a one-player ballot is stored as a number, a longer one as a list', () => {
    expect(JSON.stringify(normalizeAwardPicks({ mvp: [4] }))).toBe('{"mvp":4}');
    expect(JSON.stringify(normalizeAwardPicks({ forward: 2, mvp: [4, 2, 7] }))).toBe('{"mvp":[4,2,7],"forward":2}');
    expect(normalizeAwardPicks({ mvp: [] })).toBeUndefined();
    expect(mvpBallot({ mvp: 3 })).toEqual([3]);
    expect(pickedUserIds({ mvp: [1, 2], defender: 5 })).toEqual([1, 2, 5]);
  });
  it('a ballot is full: three different players, or every candidate when fewer played', () => {
    expect(validMvpBallot({ mvp: [1, 2, 3] }, 5)).toBe(true);
    expect(validMvpBallot({ mvp: 1 }, 5)).toBe(false);
    expect(validMvpBallot({ mvp: [1, 2] }, 5)).toBe(false);
    expect(validMvpBallot({ mvp: [1, 2] }, 2)).toBe(true);
    expect(validMvpBallot({ mvp: 1 }, 1)).toBe(true);
    expect(validMvpBallot({ mvp: [1] }, 2)).toBe(false);
    expect(validMvpBallot({}, 5)).toBe(true);
    expect(validMvpBallot({ mvp: [1, 1, 2] }, 5)).toBe(false);
    expect(validMvpBallot({ mvp: [1, 2, 3, 4] }, 5)).toBe(false);
    expect(mvpBallotSize(7)).toBe(3);
    expect(mvpBallotSize(2)).toBe(2);
    expect(mvpBallotSize(0)).toBe(0);
    expect(mvpQuestion(3)).toBe(AWARD_QUESTION.mvp);
    expect(mvpQuestion(2)).toBe('Кто лучшие игроки матча? Расставь обоих по местам.');
    expect(mvpQuestion(1)).toBe('Кто лучший игрок матча?');
    expect(pointsWord(1)).toBe('1 очко');
    expect(pointsWord(42)).toBe('42 очка');
    expect(pointsWord(45)).toBe('45 очков');
  });
});
