import {
  priorActualFromWeekBlocks,
  projectedMatchupCumulative,
  rosterWeekProj,
  sumRosterRemainingProj,
} from './matchupProjectedTotals';

describe('projectedMatchupCumulative', () => {
  it('adds completed weeks, this week, and remaining weeks', () => {
    expect(projectedMatchupCumulative({
      priorActual: 193.9,
      focusWeekProj: 160.3,
      remainingProj: 155.1,
    })).toBeCloseTo(509.3);
  });

  it('returns null when this week has no projection', () => {
    expect(projectedMatchupCumulative({
      priorActual: 193.9,
      focusWeekProj: null,
      remainingProj: 155.1,
    })).toBeNull();
  });
});

describe('sumRosterRemainingProj', () => {
  const byWeek = {
    17: { 4: 155.1, 8: 148.2 },
  };

  it('sums remaining week P50s for a roster', () => {
    expect(sumRosterRemainingProj(byWeek, 4, [17])).toBeCloseTo(155.1);
    expect(rosterWeekProj(byWeek, 17, 8)).toBeCloseTo(148.2);
  });

  it('returns 0 when no weeks remain', () => {
    expect(sumRosterRemainingProj(byWeek, 4, [])).toBe(0);
  });

  it('returns null until every remaining week has a projection', () => {
    expect(sumRosterRemainingProj(byWeek, 4, [17, 18])).toBeNull();
  });
});

describe('priorActualFromWeekBlocks', () => {
  const blocks = [
    { weekNumber: 15, leftTotalValue: 193.9, rightTotalValue: 168.8 },
    { weekNumber: 16, leftTotalValue: 0, rightTotalValue: 0 },
    { weekNumber: 17, leftTotalValue: 0, rightTotalValue: 0 },
  ];

  it('sums weeks before the focus week and ignores later actuals', () => {
    expect(priorActualFromWeekBlocks(blocks, 'left', 16)).toBeCloseTo(193.9);
    expect(priorActualFromWeekBlocks(blocks, 'right', 16)).toBeCloseTo(168.8);
  });
});
