import { applySleeperMatchupPlayerPatches } from './sleeperMatchupPatches';

const watson = '8167';

function week12Roster7(players, extra = {}) {
  return {
    roster_id: 7,
    players,
    players_points: extra.players_points || Object.fromEntries(
      (players || []).map((id) => [id, 1]),
    ),
    starters: extra.starters || ['11632'],
  };
}

test('adds Watson to 2026 week 12 roster 7 when Sleeper omitted him', () => {
  const other = { roster_id: 1, players: ['1'], players_points: { 1: 4 } };
  const patched = applySleeperMatchupPlayerPatches(
    [other, week12Roster7(['11632', '8144'])],
    2026,
    12,
  );

  expect(patched[0]).toEqual(other);
  expect(patched[1].players).toEqual(['11632', '8144', watson]);
  expect(patched[1].players_points[watson]).toBe(0);
  expect(patched[1].players_points['11632']).toBe(1);
  expect(patched[1].starters).toEqual(['11632']);
});

test('no-op when Sleeper already has him, including numeric ids', () => {
  const withString = week12Roster7(['11632', watson], {
    players_points: { 11632: 7.7, [watson]: 16.5 },
  });
  const withNumber = week12Roster7(['11632', 8167], {
    players_points: { 11632: 7.7, 8167: 16.5 },
  });

  expect(applySleeperMatchupPlayerPatches([withString], '2026', '12')[0]).toBe(withString);
  const numericPatched = applySleeperMatchupPlayerPatches([withNumber], 2026, 12)[0];
  expect(numericPatched.players).toEqual(['11632', 8167]);
  expect(numericPatched.players.filter((id) => String(id) === watson)).toHaveLength(1);
  expect(numericPatched.players_points[watson] ?? numericPatched.players_points[8167]).toBe(16.5);
});

test('does not apply to other weeks, seasons, or rosters', () => {
  const entry = week12Roster7(['11632']);
  expect(applySleeperMatchupPlayerPatches([entry], 2026, 11)[0]).toBe(entry);
  expect(applySleeperMatchupPlayerPatches([entry], 2025, 12)[0]).toBe(entry);
  expect(applySleeperMatchupPlayerPatches(
    [{ ...entry, roster_id: 8 }],
    2026,
    12,
  )[0].players).toEqual(['11632']);
});

test('returns non-arrays unchanged', () => {
  expect(applySleeperMatchupPlayerPatches(null, 2026, 12)).toBe(null);
  expect(applySleeperMatchupPlayerPatches(undefined, 2026, 12)).toBe(undefined);
});
