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
