import {
  isPlayoffFieldLocked,
  orderFieldByWeekScore,
  playoffBankedThrough,
  rankLockedPlayoffField,
  regularSeasonBankedThrough,
  topSeedsFromTotals,
} from './playoffFieldRank';

describe('rankLockedPlayoffField', () => {
  const seed = { 1: 100, 2: 90, 3: 80, 4: 70, 5: 60 };

  it('locks the week-14 top 4 and ranks them by the playoff totals it is given', () => {
    const field = rankLockedPlayoffField(seed, { 1: 100, 2: 140, 3: 80, 4: 70, 5: 200 });
    expect(field.map((row) => row.rosterId)).toEqual([2, 1, 3, 4]);
    expect(field.map((row) => row.place)).toEqual([1, 2, 3, 4]);
    expect(field.find((row) => row.rosterId === 5)).toBeUndefined();
  });

  it('seeds the higher best-ball total when Sleeper points would flip the cut', () => {
    // Week 14 set lineups had Hwang ahead. Best-ball totals put Davis in.
    const seeds = topSeedsFromTotals({
      1: 2283,
      2: 2256.5,
      3: 2157.8,
      4: 2011.3,
      5: 2004.6,
    });
    expect(seeds.map((row) => row.roster_id)).toEqual([1, 2, 3, 4]);
    expect(seeds.find((row) => row.roster_id === 5)).toBeUndefined();
  });

  it('banks a finished scoreboard week before Tuesday', () => {
    expect(regularSeasonBankedThrough({
      completedWeeks: 13,
      currentWeek: 14,
      scoreboardComplete: true,
    })).toBe(14);
    expect(regularSeasonBankedThrough({
      completedWeeks: 13,
      currentWeek: 14,
      scoreboardComplete: false,
    })).toBe(13);
    expect(isPlayoffFieldLocked({
      completedWeeks: 13,
      currentWeek: 14,
      scoreboardComplete: true,
    })).toBe(true);
    expect(isPlayoffFieldLocked({
      completedWeeks: 13,
      currentWeek: 14,
      scoreboardComplete: false,
    })).toBe(false);
    expect(isPlayoffFieldLocked({
      completedWeeks: 14,
      currentWeek: 14,
      scoreboardComplete: false,
    })).toBe(true);
    expect(isPlayoffFieldLocked({
      completedWeeks: 14,
      currentWeek: 15,
      scoreboardComplete: false,
    })).toBe(true);
  });

  it('banks finished playoff weeks without touching the week-14 seed lock', () => {
    expect(playoffBankedThrough({
      completedWeeks: 14,
      currentWeek: 15,
      scoreboardComplete: false,
    })).toBe(14);
    expect(playoffBankedThrough({
      completedWeeks: 14,
      currentWeek: 15,
      scoreboardComplete: true,
    })).toBe(15);
    expect(playoffBankedThrough({
      completedWeeks: 15,
      currentWeek: 16,
      scoreboardComplete: false,
    })).toBe(15);
  });

  it('orders that same field by the current week score', () => {
    const field = rankLockedPlayoffField(seed, seed);
    const week = orderFieldByWeekScore(field, { 1: 10, 2: 4, 3: 30, 4: 12, 5: 99 });
    expect(week.map((row) => row.rosterId)).toEqual([3, 4, 1, 2]);
    expect(week).toHaveLength(4);
  });
});
