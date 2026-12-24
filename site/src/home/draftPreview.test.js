import {
  buildDraftPreviewRounds,
  buildTradedPickMap,
  isProjectedDraftPlace,
  mergeTradedPickLists,
  pickNumForPlace,
  previewPlaceToRosterId,
  rankPlayoffFieldByWinPct,
} from './draftPreview';

const REG = {
  1: 140,
  2: 130,
  3: 120,
  4: 110,
  5: 100,
  6: 90,
  7: 80,
  8: 70,
  9: 60,
  10: 50,
};

describe('previewPlaceToRosterId', () => {
  it('locks places 5–10 from regular-season order and ranks 1–4 by playoff totals', () => {
    const places = previewPlaceToRosterId({
      season: 2026,
      regSeasonTotals: REG,
      playoffTotals: { 1: 10, 2: 40, 3: 20, 4: 30, 5: 999 },
    });

    expect(places[1]).toBe(2);
    expect(places[2]).toBe(4);
    expect(places[3]).toBe(3);
    expect(places[4]).toBe(1);
    expect(places[5]).toBe(5);
    expect(places[6]).toBe(6);
    expect(places[10]).toBe(10);
    expect(pickNumForPlace(10)).toBe(1);
    expect(pickNumForPlace(5)).toBe(6);
    expect(pickNumForPlace(4)).toBe(7);
    expect(pickNumForPlace(1)).toBe(10);
  });

  it('does not let a missed-playoff team jump into places 1–4', () => {
    const places = previewPlaceToRosterId({
      season: 2026,
      regSeasonTotals: REG,
      playoffTotals: { 1: 1, 2: 1, 3: 1, 4: 1, 10: 500 },
    });
    expect([places[1], places[2], places[3], places[4]].sort()).toEqual([1, 2, 3, 4]);
    expect(places[10]).toBe(10);
  });

  it('ranks places 1–4 by title win % when those odds are supplied', () => {
    const places = previewPlaceToRosterId({
      season: 2026,
      regSeasonTotals: REG,
      playoffTotals: { 1: 10, 2: 40, 3: 20, 4: 30, 5: 999 },
      winPctByRoster: { 1: 8, 2: 22, 3: 46, 4: 24 },
    });

    expect(places[1]).toBe(3);
    expect(places[2]).toBe(4);
    expect(places[3]).toBe(2);
    expect(places[4]).toBe(1);
    expect(places[5]).toBe(5);
    expect(places[10]).toBe(10);
  });

  it('keeps current playoff order when win % ties', () => {
    const ranked = rankPlayoffFieldByWinPct(
      [
        { rosterId: 2, place: 1, seed: 2 },
        { rosterId: 4, place: 2, seed: 4 },
      ],
      { 2: 30, 4: 30 },
    );
    expect(ranked.map((row) => row.rosterId)).toEqual([2, 4]);
  });
});

describe('buildTradedPickMap', () => {
  it('keeps the later owner when the same 2027 pick appears twice', () => {
    const merged = mergeTradedPickLists(
      [{ season: '2027', round: 1, roster_id: 10, owner_id: 3 }],
      [{ season: '2027', round: 1, roster_id: 10, owner_id: 8 }],
    );
    const tradedMap = buildTradedPickMap(merged, '2027');
    expect(tradedMap['2027-1-10']).toBe(8);
  });

  it('ignores picks from other draft years', () => {
    const tradedMap = buildTradedPickMap(
      [{ season: '2026', round: 1, roster_id: 10, owner_id: 3 }],
      '2027',
    );
    expect(tradedMap['2027-1-10']).toBeUndefined();
  });
});

describe('buildDraftPreviewRounds', () => {
  const rosterMap = {
    1: { teamName: 'Alpha', user: { avatar_url: 'a.png' } },
    2: { teamName: 'Bravo', user: { avatar_url: 'b.png' } },
    10: { teamName: 'Juliet', user: { avatar_url: 'j.png' } },
  };

  it('lists upcoming picks and marks playoff places as projected', () => {
    const rounds = buildDraftPreviewRounds({
      placeToRosterId: { 1: 2, 4: 1, 10: 10 },
      tradedMap: { '2027-1-10': 2 },
      draftYear: '2027',
      rosterMap,
    });
    const first = rounds[0].picks;
    expect(first[0]).toMatchObject({
      pickLabel: '1.01',
      place: 10,
      ownerRosterId: 2,
      originalRosterId: 10,
      originalTeamName: 'Juliet',
      originalAvatarUrl: 'j.png',
      isTraded: true,
      projected: false,
    });
    expect(first[6]).toMatchObject({
      pickLabel: '1.07',
      ownerRosterId: 1,
      projected: true,
    });
    expect(first[9]).toMatchObject({
      pickLabel: '1.10',
      ownerRosterId: 2,
      projected: true,
    });
    expect(isProjectedDraftPlace(4)).toBe(true);
    expect(isProjectedDraftPlace(5)).toBe(false);
    expect(isProjectedDraftPlace(1, { playoffsComplete: true })).toBe(false);
  });

  it('attaches title win % to projected playoff places', () => {
    const rounds = buildDraftPreviewRounds({
      placeToRosterId: { 1: 2, 4: 1, 10: 10 },
      tradedMap: {},
      draftYear: '2027',
      rosterMap,
      winPctByRoster: { 1: 8.2, 2: 46 },
    });
    const first = rounds[0].picks;
    expect(first[6].winPct).toBe(8.2);
    expect(first[9].winPct).toBe(46);
    expect(first[0].winPct).toBeNull();
  });
});
