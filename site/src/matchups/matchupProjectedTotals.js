/**
 * Projected matchup totals: this week's HProj/Live Proj, plus a cumulative
 * that also counts completed weeks and any remaining weeks in the window.
 */

export function projectedMatchupCumulative({
  priorActual = 0,
  focusWeekProj = null,
  remainingProj = 0,
} = {}) {
  if (!Number.isFinite(focusWeekProj)) return null;
  const prior = Number(priorActual);
  const rest = Number(remainingProj);
  return (Number.isFinite(prior) ? prior : 0)
    + focusWeekProj
    + (Number.isFinite(rest) ? rest : 0);
}

export function rosterWeekProj(byWeek, week, rosterId) {
  if (!byWeek || week == null || rosterId == null) return null;
  const weekMap = byWeek[week] || byWeek[String(week)] || null;
  if (!weekMap) return null;
  const value = weekMap[rosterId] ?? weekMap[String(rosterId)];
  return Number.isFinite(value) ? value : null;
}

export function sumRosterRemainingProj(byWeek, rosterId, weeks) {
  if (!Array.isArray(weeks) || weeks.length === 0) return 0;
  let sum = 0;
  let any = false;
  for (const week of weeks) {
    const value = rosterWeekProj(byWeek, week, rosterId);
    if (!Number.isFinite(value)) return null;
    sum += value;
    any = true;
  }
  return any ? sum : 0;
}

export function priorActualFromWeekBlocks(weekBlocks, side, focusWeek) {
  const skipFrom = Number(focusWeek);
  const key = side === 'right' ? 'rightTotalValue' : 'leftTotalValue';
  return (Array.isArray(weekBlocks) ? weekBlocks : []).reduce((acc, block) => {
    if (!block) return acc;
    if (Number.isFinite(skipFrom) && Number(block.weekNumber) >= skipFrom) return acc;
    const value = block[key];
    return acc + (value != null ? Number(value) : 0);
  }, 0);
}
