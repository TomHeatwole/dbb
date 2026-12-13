import { orderFieldByWeekScore, rankLockedPlayoffField } from './playoffFieldRank';

describe('rankLockedPlayoffField', () => {
  const seed = { 1: 100, 2: 90, 3: 80, 4: 70, 5: 60 };

  it('locks the week-14 top 4 and ranks them by season points', () => {
    const field = rankLockedPlayoffField(seed, { 1: 100, 2: 140, 3: 80, 4: 70, 5: 200 });
    expect(field.map((row) => row.rosterId)).toEqual([2, 1, 3, 4]);
    expect(field.map((row) => row.place)).toEqual([1, 2, 3, 4]);
    expect(field.find((row) => row.rosterId === 5)).toBeUndefined();
  });

  it('orders that same field by the current week score', () => {
    const field = rankLockedPlayoffField(seed, seed);
    const week = orderFieldByWeekScore(field, { 1: 10, 2: 4, 3: 30, 4: 12, 5: 99 });
    expect(week.map((row) => row.rosterId)).toEqual([3, 4, 1, 2]);
    expect(week).toHaveLength(4);
  });
});
