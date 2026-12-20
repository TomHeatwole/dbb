export const PLAYOFF_FIELD_SIZE = 4;
export const PLAYOFF_LOCK_WEEK = 14;

function roundTenth(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

export function rankLockedPlayoffField(seedTotals, seasonTotals) {
  const field = Object.keys(seedTotals || {})
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id))
    .map((rosterId) => ({
      rosterId,
      seedPoints: Number(seedTotals[rosterId] ?? seedTotals[String(rosterId)]) || 0,
    }))
    .sort((a, b) => b.seedPoints - a.seedPoints || a.rosterId - b.rosterId)
    .slice(0, PLAYOFF_FIELD_SIZE);

  return field
    .map((row, index) => ({
      rosterId: row.rosterId,
      seed: index + 1,
      totalPoints: roundTenth(
        seasonTotals?.[row.rosterId] ?? seasonTotals?.[String(row.rosterId)] ?? row.seedPoints,
      ),
    }))
    .sort((a, b) => b.totalPoints - a.totalPoints || a.seed - b.seed)
    .map((row, index) => ({ ...row, place: index + 1 }));
}

/**
 * How many regular-season weeks are final for seeding and banked odds.
 * A finished scoreboard counts that week before Tuesday's calendar rollover,
 * which is the same rule the home playoff cards use.
 */
export function regularSeasonBankedThrough({
  completedWeeks,
  currentWeek,
  scoreboardComplete,
  regSeasonWeeks = PLAYOFF_LOCK_WEEK,
}) {
  const completed = Math.max(0, Math.min(regSeasonWeeks, Number(completedWeeks) || 0));
  const week = Number(currentWeek);
  if (
    scoreboardComplete
    && Number.isFinite(week)
    && week >= 1
    && week <= regSeasonWeeks
  ) {
    return Math.max(completed, week);
  }
  return completed;
}

/**
 * Last playoff week whose actual score is locked into title odds.
 * Returns 14 when no playoff week is final yet.
 */
export function playoffBankedThrough({
  completedWeeks,
  currentWeek,
  scoreboardComplete,
  playoffStartWeek = 15,
  playoffEndWeek = 17,
}) {
  const floor = playoffStartWeek - 1;
  const completed = Math.max(0, Number(completedWeeks) || 0);
  let banked = Math.max(floor, Math.min(playoffEndWeek, completed));
  const week = Number(currentWeek);
  if (
    scoreboardComplete
    && Number.isFinite(week)
    && week >= playoffStartWeek
    && week <= playoffEndWeek
  ) {
    banked = Math.max(banked, week);
  }
  return banked;
}

/** True once the week-14 field is final: calendar, or that week's scoreboard. */
export function isPlayoffFieldLocked({
  completedWeeks,
  currentWeek,
  scoreboardComplete,
  regSeasonWeeks = PLAYOFF_LOCK_WEEK,
}) {
  const banked = regularSeasonBankedThrough({
    completedWeeks,
    currentWeek,
    scoreboardComplete,
    regSeasonWeeks,
  });
  const week = Number(currentWeek);
  return banked >= regSeasonWeeks || (Number.isFinite(week) && week > regSeasonWeeks);
}

/**
 * Top seeds from best-ball season totals. `totals` is rosterId → points.
 * Ties break to the lower roster id, matching the home playoff card.
 */
export function topSeedsFromTotals(totals, spots = PLAYOFF_FIELD_SIZE) {
  return Object.keys(totals || {})
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id))
    .map((rosterId) => ({
      roster_id: rosterId,
      points_scored: roundTenth(totals[rosterId] ?? totals[String(rosterId)]),
    }))
    .sort((a, b) => b.points_scored - a.points_scored || a.roster_id - b.roster_id)
    .slice(0, spots)
    .map((row, index) => ({ ...row, place: index + 1 }));
}

export function orderFieldByWeekScore(field, weekPoints) {
  return (field || [])
    .map((row) => ({
      ...row,
      weekPoints: roundTenth(
        weekPoints?.[row.rosterId] ?? weekPoints?.[String(row.rosterId)] ?? 0,
      ),
    }))
    .sort((a, b) => b.weekPoints - a.weekPoints || a.place - b.place);
}
