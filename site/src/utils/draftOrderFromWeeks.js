import { buildFinalStandings, playoffFormatForSeason } from '../scenarios/playoffStandings';

const REG_SEASON_END = 14;
const SEASON_END = 17;

function roundTenth(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

/** Sleeper matchup points from fetchScoresData weeks (matches /yoffs + settlement). */
function collectWeekPoints(weeksData) {
  const weekPoints = {};
  const rosterIds = new Set();
  for (let week = 1; week <= SEASON_END; week += 1) {
    const rows = weeksData?.[week - 1];
    if (!Array.isArray(rows)) continue;
    const map = {};
    for (const entry of rows) {
      if (!entry || entry.roster_id == null) continue;
      const id = Number(entry.roster_id);
      if (!Number.isInteger(id)) continue;
      map[id] = roundTenth(entry.points);
      rosterIds.add(id);
    }
    weekPoints[week] = map;
  }
  return { weekPoints, rosterIds: [...rosterIds] };
}

function sumRange(weekPoints, rosterId, start, end) {
  let sum = 0;
  for (let w = start; w <= end; w += 1) {
    sum += weekPoints[w]?.[rosterId] ?? 0;
  }
  return roundTenth(sum);
}

/**
 * Final placements for cumulative-format seasons (2024, 2026+, etc.).
 * @returns {Object<number, number>} place → rosterId
 */
export function cumulativeFinalPlacements(season, weeksData) {
  const { weekPoints, rosterIds } = collectWeekPoints(weeksData);
  const regSeasonTotals = {};
  const playoffTotals = {};
  const playoffWeekTotals = {};
  for (const id of rosterIds) {
    regSeasonTotals[id] = sumRange(weekPoints, id, 1, REG_SEASON_END);
    playoffWeekTotals[id] = [
      weekPoints[15]?.[id] ?? 0,
      weekPoints[16]?.[id] ?? 0,
      weekPoints[17]?.[id] ?? 0,
    ];
    playoffTotals[id] = roundTenth(
      playoffWeekTotals[id][0] + playoffWeekTotals[id][1] + playoffWeekTotals[id][2],
    );
  }
  const standings = buildFinalStandings(regSeasonTotals, playoffTotals, {
    format: playoffFormatForSeason(season),
    playoffWeekTotals,
  });
  const placeToRosterId = {};
  for (const row of standings) {
    if (row.place != null && row.rosterId != null) {
      placeToRosterId[row.place] = row.rosterId;
    }
  }
  return placeToRosterId;
}