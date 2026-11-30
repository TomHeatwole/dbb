import { cumulativeFinalPlacements } from './draftOrderFromWeeks';

function weekRows(totalsByRoster) {
  return Object.entries(totalsByRoster).map(([roster_id, points]) => ({
    roster_id: Number(roster_id),
    points,
  }));
}

function seasonWeeks(weekly) {
  const weeks = Array.from({ length: 17 }, () => null);
  for (const [weekNum, rows] of Object.entries(weekly)) {
    weeks[Number(weekNum) - 1] = weekRows(rows);
  }
  return weeks;
}

describe('cumulativeFinalPlacements', () => {
  it('seeds playoffs from weeks 1–14 only (not full-season points)', () => {
    const regWeeks = {};
    for (let wk = 1; wk <= 14; wk += 1) {
      regWeeks[wk] = { 1: 100, 2: 90, 3: 80, 4: 70, 5: 10 };
    }
    const weeksData = seasonWeeks({
      ...regWeeks,
      // Roster 5 outscores everyone in the playoffs but missed on regular season.
      15: { 1: 10, 2: 10, 3: 10, 4: 10, 5: 200 },
      16: { 1: 10, 2: 10, 3: 10, 4: 10, 5: 200 },
      17: { 1: 10, 2: 10, 3: 10, 4: 10, 5: 200 },
    });

    const places = cumulativeFinalPlacements('2024', weeksData);
    const playoffIds = new Set([places[1], places[2], places[3], places[4]]);

    expect(playoffIds.has(4)).toBe(true);
    expect(playoffIds.has(5)).toBe(false);
    expect(places[1]).toBe(1);
  });
});