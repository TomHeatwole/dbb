import { matchupWinProbCompareWindow, resolveMatchupWinProbWeek, sumRange } from './matchupWinProbWeek';

describe('resolveMatchupWinProbWeek', () => {
  it('uses the current NFL week when it is in the matchup', () => {
    expect(resolveMatchupWinProbWeek([15, 16, 17], 16)).toBe(16);
  });

  it('uses the first remaining playoff week before the window starts', () => {
    expect(resolveMatchupWinProbWeek([15, 16, 17], 11)).toBe(15);
  });

  it('returns null once every matchup week is in the past', () => {
    expect(resolveMatchupWinProbWeek([15, 16], 17)).toBe(null);
  });
});

describe('matchupWinProbCompareWindow', () => {
  it('shows the toggle in playoff week 15 because weeks 16–17 remain', () => {
    const window = matchupWinProbCompareWindow([15, 16, 17], 15);
    expect(window.focusWeek).toBe(15);
    expect(window.remainingWeeks).toEqual([16, 17]);
    expect(window.showCompareToggle).toBe(true);
  });

  it('shows the toggle in playoff week 17 from banked weeks 15–16', () => {
    const window = matchupWinProbCompareWindow([15, 16, 17], 17);
    expect(window.priorWeeks).toEqual([15, 16]);
    expect(window.remainingWeeks).toEqual([]);
    expect(window.showCompareToggle).toBe(true);
  });

  it('hides the toggle for a single-week matchup', () => {
    expect(matchupWinProbCompareWindow([15], 15).showCompareToggle).toBe(false);
  });
});

describe('sumRange', () => {
  it('sums inclusive weeks that have totals', () => {
    expect(sumRange({ 15: 10, 16: 20, 17: 30 }, 15, 16)).toBe(30);
  });
});
