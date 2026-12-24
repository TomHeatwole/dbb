import { getHomeCardCompletedWeeks } from '../utils/DateHelper';
import { fetchScoresData } from '../lookups/ScoresLookup';
import { fetchTeamData } from '../lookups/TeamLookup';
import { fetchPlayersData, fetchPlayerIdMap } from '../lookups/PlayerLookup';
import { StartSitSort } from '../players/StartSitDecider';
import { getWeekScoreBreakdown, getPlayerSeasonTotalsMap } from '../scores/ScoresParser';
import {
  PLAYOFF_LOCK_WEEK,
  orderFieldByWeekScore,
  rankLockedPlayoffField,
} from './playoffFieldRank';

export { orderFieldByWeekScore, rankLockedPlayoffField } from './playoffFieldRank';

function teamName(rosters, users, rosterId) {
  const roster = (rosters || []).find((r) => String(r.roster_id) === String(rosterId));
  if (!roster) return `Team ${rosterId}`;
  const user = (users || []).find((u) => String(u.user_id) === String(roster.owner_id));
  if (user && user.metadata && user.metadata.team_name) return user.metadata.team_name;
  if (user && user.display_name) return `Team ${user.display_name}`;
  return `Team ${rosterId}`;
}

function teamAvatar(rosters, users, rosterId) {
  const roster = (rosters || []).find((r) => String(r.roster_id) === String(rosterId));
  if (!roster) return null;
  const user = (users || []).find((u) => String(u.user_id) === String(roster.owner_id));
  if (!user) return null;
  return user.team_avatar_url || user.user_avatar_url || user.avatar_url || null;
}

function pointsForWeek(weeksData, players, idMap, seasonTotalsMap, week) {
  const totals = {};
  const weekEntries = weeksData[week - 1] || [];
  const breakdown = getWeekScoreBreakdown(weeksData, week) || {};
  weekEntries.forEach((entry) => {
    if (!entry || entry.roster_id == null) return;
    const rid = Number(entry.roster_id);
    if (!Number.isFinite(rid)) return;
    const raw = breakdown[rid];
    let pts = 0;
    if (typeof entry.points === 'number' && Number.isFinite(entry.points)) {
      pts = entry.points;
    }
    if (raw && players && idMap) {
      try {
        const computed = StartSitSort(raw, players, idMap, null, null, seasonTotalsMap);
        if (computed && typeof computed.starterTotal === 'number') {
          pts = computed.starterTotal;
        }
      } catch (_) {
        // Keep the Sleeper matchup total when the best-ball lineup cannot be built.
      }
    }
    if (Number.isFinite(pts)) {
      totals[rid] = (totals[rid] || 0) + pts;
    }
  });
  return totals;
}

function sumWeekRange(weeksData, players, idMap, seasonTotalsMap, startWeek, endWeek) {
  const totals = {};
  const start = Math.max(1, Number(startWeek) || 1);
  const end = Math.max(0, Number(endWeek) || 0);
  for (let week = start; week <= end; week += 1) {
    const weekTotals = pointsForWeek(weeksData, players, idMap, seasonTotalsMap, week);
    Object.keys(weekTotals).forEach((rid) => {
      totals[rid] = (totals[rid] || 0) + weekTotals[rid];
    });
  }
  return totals;
}

/** Best-ball points from `startWeek` through `endWeek`, inclusive. */
export function bestBallTotalsForRange(weeksData, players, idMap, startWeek, endWeek) {
  const seasonTotalsMap = getPlayerSeasonTotalsMap(weeksData);
  return sumWeekRange(weeksData, players, idMap, seasonTotalsMap, startWeek, endWeek);
}

function sumWeeks(weeksData, players, idMap, seasonTotalsMap, throughWeek) {
  return sumWeekRange(weeksData, players, idMap, seasonTotalsMap, 1, throughWeek);
}

/**
 * Best-ball points through `throughWeek`, inclusive. Sleeper's matchup `points`
 * is the lineup that was set; standings and the home playoff card rescore the
 * optimal lineup. Those diverge on a week that just ended (week 14, 2026:
 * Davis in, House of Hwang out).
 */
export function bestBallTotalsThrough(weeksData, players, idMap, throughWeek) {
  const seasonTotalsMap = getPlayerSeasonTotalsMap(weeksData);
  return sumWeeks(weeksData, players, idMap, seasonTotalsMap, throughWeek);
}

function withTeams(rows, rosters, users) {
  return rows.map((row) => ({
    ...row,
    teamName: teamName(rosters, users, row.rosterId),
    avatarUrl: teamAvatar(rosters, users, row.rosterId),
  }));
}

const homeLoads = new Map();

async function fetchCumulativePlayoffHome(season, displayWeek) {
  const completed = getHomeCardCompletedWeeks(season, displayWeek);
  const scoreWeeks = Math.max(0, Math.min(17, completed));
  const seedWeeks = Math.min(PLAYOFF_LOCK_WEEK, scoreWeeks);
  const week = Math.max(PLAYOFF_LOCK_WEEK + 1, Math.min(17, Number(displayWeek) || PLAYOFF_LOCK_WEEK + 1));

  const [weeksData, teamData, idMap] = await Promise.all([
    fetchScoresData(season),
    fetchTeamData(season),
    fetchPlayerIdMap(),
  ]);
  if (!weeksData || !Array.isArray(weeksData)) {
    throw new Error('No scores data');
  }
  if (!teamData || !Array.isArray(teamData.rosters) || !Array.isArray(teamData.users)) {
    throw new Error('No team data');
  }

  let players = null;
  try {
    players = await fetchPlayersData(teamData.rosters);
  } catch (_) {
    players = null;
  }

  const seasonTotalsMap = getPlayerSeasonTotalsMap(weeksData);
  const seedTotals = sumWeeks(weeksData, players, idMap, seasonTotalsMap, seedWeeks);
  // Rank and display by weeks 15–17 only. Weeks 1–14 pick the field, then drop out.
  const playoffStart = PLAYOFF_LOCK_WEEK + 1;
  const playoffThrough = Math.min(17, Math.max(playoffStart, week));
  const playoffTotals = {};
  Object.keys(seedTotals).forEach((id) => {
    playoffTotals[id] = 0;
  });
  const scored = sumWeekRange(
    weeksData,
    players,
    idMap,
    seasonTotalsMap,
    playoffStart,
    playoffThrough,
  );
  Object.keys(scored).forEach((rid) => {
    playoffTotals[rid] = (playoffTotals[rid] || 0) + scored[rid];
  });
  const field = withTeams(
    rankLockedPlayoffField(seedTotals, playoffTotals),
    teamData.rosters,
    teamData.users,
  );
  const weekPoints = pointsForWeek(weeksData, players, idMap, seasonTotalsMap, week);
  const weekScores = withTeams(
    orderFieldByWeekScore(field, weekPoints),
    teamData.rosters,
    teamData.users,
  );

  return {
    weeksCount: Math.max(0, playoffThrough - PLAYOFF_LOCK_WEEK),
    week,
    field,
    weekScores,
  };
}

export function loadCumulativePlayoffHome(season, displayWeek) {
  const key = `${season}:${displayWeek}:playoff`;
  if (!homeLoads.has(key)) {
    homeLoads.set(
      key,
      fetchCumulativePlayoffHome(season, displayWeek).catch((err) => {
        homeLoads.delete(key);
        throw err;
      }),
    );
  }
  return homeLoads.get(key);
}
