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
    if (raw && players && idMap) {
      try {
        const computed = StartSitSort(raw, players, idMap, null, null, seasonTotalsMap);
        if (computed && typeof computed.starterTotal === 'number') {
          pts = computed.starterTotal;
        }
      } catch (_) {
        pts = 0;
      }
    } else if (typeof entry.points === 'number') {
      pts = entry.points;
    }
    if (Number.isFinite(pts)) {
      totals[rid] = (totals[rid] || 0) + pts;
    }
  });
  return totals;
}

function sumWeeks(weeksData, players, idMap, seasonTotalsMap, throughWeek) {
  const totals = {};
  for (let week = 1; week <= throughWeek; week += 1) {
    const weekTotals = pointsForWeek(weeksData, players, idMap, seasonTotalsMap, week);
    Object.keys(weekTotals).forEach((rid) => {
      totals[rid] = (totals[rid] || 0) + weekTotals[rid];
    });
  }
  return totals;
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
  const seasonTotals = scoreWeeks === seedWeeks
    ? seedTotals
    : sumWeeks(weeksData, players, idMap, seasonTotalsMap, scoreWeeks);
  const field = withTeams(
    rankLockedPlayoffField(seedTotals, seasonTotals),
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
    weeksCount: scoreWeeks,
    week,
    field,
    weekScores,
  };
}

export function loadCumulativePlayoffHome(season, displayWeek) {
  const key = `${season}:${displayWeek}`;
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
