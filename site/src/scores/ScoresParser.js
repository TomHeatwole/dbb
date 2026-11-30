// ScoresParser.js
// Helper functions for parsing and analyzing weeksParsedData

import { STARTER_POSITION_NAMES } from '../utils/global_constants';

export function getStandings(weeksParsedData) {
  // Accumulate points for each roster_id
  const pointsMap = {};
  if (!weeksParsedData) return [];
  for (const week of weeksParsedData) {
    if (!week) continue;
    for (const entry of week) {
      if (!entry || entry.roster_id == null) continue;
      if (!pointsMap[entry.roster_id]) pointsMap[entry.roster_id] = 0;
      pointsMap[entry.roster_id] += entry.points;
    }
  }
  // Convert to array for sorting, round to nearest tenth
  let arr = Object.entries(pointsMap).map(([roster_id, points_scored]) => ({
    roster_id: Number(roster_id),
    points_scored: Math.round(points_scored * 10) / 10
  }));
  // Sort descending by points_scored
  arr.sort((a, b) => b.points_scored - a.points_scored);
  // Assign place and numTied, skipping places for ties
  let place = 1;
  let i = 0;
  while (i < arr.length) {
    const pointsForPlace = arr[i].points_scored;
    let j = i;
    while (j < arr.length && arr[j].points_scored === pointsForPlace) {
      j += 1;
    }
    const numTied = j - i;
    for (let k = i; k < j; k += 1) {
      arr[k].place = place;
      arr[k].numTied = numTied;
    }
    i = j;
    place += numTied;
  }
  // Already sorted by score descending
  return arr;
}

export function getPlayerTotals(weeksParsedData) {
  // { roster_id: { roster_id, players: [ { id, pts } ] } }
  const result = {};
  if (!weeksParsedData) return result;
  for (const week of weeksParsedData) {
    if (!week) continue;
    for (const entry of week) {
      if (!entry || entry.roster_id == null || !entry.players_points) continue;
      const rid = entry.roster_id;
      if (!result[rid]) result[rid] = { roster_id: rid, players: {} };
      for (const [pid, pts] of Object.entries(entry.players_points)) {
        if (!result[rid].players[pid]) result[rid].players[pid] = 0;
        result[rid].players[pid] += pts;
      }
    }
  }
  // Convert players object to array for each roster, sorted by pts descending and rounded to one decimal
  for (const rid in result) {
    result[rid].players = Object.entries(result[rid].players)
      .map(([id, pts]) => ({ id, pts: Math.round(pts * 10) / 10 }))
      .sort((a, b) => b.pts - a.pts);
  }
  return result;
}

export function getPlayerSeasonTotalsMap(weeksParsedData) {
  // Returns: { playerId: totalSeasonPoints }
  // This aggregates points across ALL rosters for each player
  const result = {};
  if (!weeksParsedData || !Array.isArray(weeksParsedData)) {
    return result;
  }
  for (const week of weeksParsedData) {
    if (!week || !Array.isArray(week)) {
      continue;
    }
    for (const entry of week) {
      if (!entry || !entry.players_points) {
        continue;
      }
      for (const [pid, pts] of Object.entries(entry.players_points)) {
        if (pid && pts != null && typeof pts === 'number') {
          if (!result[pid]) {
            result[pid] = 0;
          }
          result[pid] += pts;
        }
      }
    }
  }
  // Round to one decimal for consistency
  for (const pid in result) {
    result[pid] = Math.round(result[pid] * 10) / 10;
  }
  return result;
}

export function getWeekScoreBreakdown(weeksParsedData, week, rostersData = null) {
  // week is 1-based index
  if (!weeksParsedData || !weeksParsedData[week - 1]) return {};
  const weekData = weeksParsedData[week - 1];
  const result = {};
  for (const entry of weekData) {
    if (!entry || entry.roster_id == null) continue;
    
    // Use entry.players if available, otherwise fall back to roster.players
    let playersArray = entry.players;
    let startersArray = entry.starters;
    
    // If players array is missing/empty and we have roster data, use roster as fallback
    if ((!playersArray || playersArray.length === 0) && rostersData && Array.isArray(rostersData)) {
      const roster = rostersData.find(r => r && Number(r.roster_id) === Number(entry.roster_id));
      if (roster && Array.isArray(roster.players)) {
        playersArray = roster.players;
        // For future weeks with no lineup set, treat all roster players as bench
        startersArray = [];
      }
    }
    
    const starters = (startersArray || []).map((pid, i) => ({
      id: pid,
      pts: entry.starters_points && entry.starters_points[i] != null ? entry.starters_points[i] : 0
    }));
    // Bench = all players not in starters
    const starterSet = new Set(startersArray || []);
    const bench = (playersArray || [])
      .filter(pid => !starterSet.has(pid))
      .map(pid => ({
        id: pid,
        pts: entry.players_points && entry.players_points[pid] != null ? entry.players_points[pid] : 0
      }));
    const starterTotal = starters.reduce((sum, p) => sum + p.pts, 0);
    const benchTotal = bench.reduce((sum, p) => sum + p.pts, 0);
    result[entry.roster_id] = {
      starters,
      bench,
      starterTotal: Math.round(starterTotal * 10) / 10,
      benchTotal: Math.round(benchTotal * 10) / 10
    };
  }
  return result;
}

export function getWeeklyStandings(weeksParsedData, start_week, end_week) {
  // weeksParsedData: array of weeks, each week is array of entries
  // start_week, end_week: 1-based inclusive
  if (!weeksParsedData || !Array.isArray(weeksParsedData)) return [];
  const standingsByWeek = [];
  const runningTotals = {};
  for (let w = start_week; w <= end_week; ++w) {
    const weekIdx = w - 1;
    const week = weeksParsedData[weekIdx];
    if (!week) {
      standingsByWeek.push([]);
      continue;
    }
    // Map roster_id to points for this week
    const weekPoints = {};
    for (const entry of week) {
      if (!entry || entry.roster_id == null) continue;
      weekPoints[entry.roster_id] = entry.points;
      if (!runningTotals[entry.roster_id]) runningTotals[entry.roster_id] = 0;
      runningTotals[entry.roster_id] += entry.points;
    }
    // Build standings for this week
    const weekArr = Object.entries(weekPoints).map(([rosterId, points]) => ({
      rosterId: Number(rosterId),
      points: Math.round(points * 10) / 10,
      runningTotalPoints: Math.round(runningTotals[rosterId] * 10) / 10
    }));
    // Sort by points descending
    weekArr.sort((a, b) => b.points - a.points);
    standingsByWeek.push(weekArr);
  }
  return standingsByWeek;
}

export function getPositionalBreakdownData(weeksParsedData, start_week, end_week) {
  // Collect all roster_ids
  const rosterIds = new Set();
  if (!weeksParsedData || !Array.isArray(weeksParsedData)) return [];
  for (let w = start_week; w <= end_week; ++w) {
    const weekIdx = w - 1;
    const week = weeksParsedData[weekIdx];
    if (!week) continue;
    for (const entry of week) {
      if (entry && entry.roster_id != null) {
        rosterIds.add(entry.roster_id);
      }
    }
  }

  // Initialize data structures for each team
  const teamDataMap = {};
  for (const rid of rosterIds) {
    teamDataMap[rid] = {
      roster_id: Number(rid),
      positional_scores: Array(STARTER_POSITION_NAMES.length).fill(0).map(() => []), // array of arrays for each position
      positional_player_breakdown: Array(STARTER_POSITION_NAMES.length).fill(0).map(() => ({})), // array of maps for each position, playerId -> { starts, cumulative_score }
    };
  }

  // Fill in data
  for (let w = start_week; w <= end_week; ++w) {
    const weekIdx = w - 1;
    const week = weeksParsedData[weekIdx];
    if (!week) continue;
    for (const entry of week) {
      if (!entry || entry.roster_id == null || !entry.starters || !entry.starters_points) continue;
      const rid = entry.roster_id;
      for (let pos = 0; pos < 11; ++pos) {
        const pid = entry.starters[pos];
        const pts = entry.starters_points[pos];
        // If no player in this position, treat as 0. Sleeper uses "0" for an empty slot.
        const score = pts != null ? pts : 0;
        teamDataMap[rid].positional_scores[pos].push(score);
        if (pid != null && pid !== 0 && pid !== '0') {
          if (!teamDataMap[rid].positional_player_breakdown[pos][pid]) {
            teamDataMap[rid].positional_player_breakdown[pos][pid] = { starts: 0, cumulative_score: 0 };
          }
          teamDataMap[rid].positional_player_breakdown[pos][pid].starts += 1;
          teamDataMap[rid].positional_player_breakdown[pos][pid].cumulative_score += score;
        }
      }
    }
  }

  // Build result
  const result = [];
  for (const rid of rosterIds) {
    const team = teamDataMap[rid];
    const positional_average_scores = team.positional_scores.map(scores => {
      if (scores.length === 0) return 0;
      const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
      return Math.round(avg * 10) / 10;
    });
    result.push({
      roster_id: team.roster_id,
      positional_average_scores,
      positional_player_breakdown: team.positional_player_breakdown
    });
  }
  return result;
}

export function getTeamPlayerBreakdown(weeksParsedData, rosterId, start_week, end_week) {
  const result = {};
  if (!weeksParsedData || !Array.isArray(weeksParsedData)) {
    return result;
  }
  const positionsCount = STARTER_POSITION_NAMES.length;
  for (let w = start_week; w <= end_week; w++) {
    const week = weeksParsedData[w - 1];
    if (!week) {
      continue;
    }
    const entry = week.find(e => e && Number(e.roster_id) === Number(rosterId));
    if (!entry) {
      continue;
    }
    const starters = Array.isArray(entry.starters) ? entry.starters : [];
    const startersPoints = Array.isArray(entry.starters_points) ? entry.starters_points : [];
    const starterSet = new Set(starters.filter(v => v != null));
    const players = Array.isArray(entry.players) ? entry.players : [];
    for (let pos = 0; pos < positionsCount; pos++) {
      const pid = starters[pos];
      if (pid == null || pid === 0 || pid === '0') {
        continue;
      }
      if (!result[pid]) {
        result[pid] = {
          playerId: pid,
          starts: 0,
          bench: 0,
          startedPositionsCounts: Array(positionsCount).fill(0),
          starterPointsSum: 0,
          benchPointsSum: 0,
        };
      }
      const pts = startersPoints[pos] != null ? startersPoints[pos] : 0;
      result[pid].starts += 1;
      result[pid].startedPositionsCounts[pos] += 1;
      result[pid].starterPointsSum += pts;
    }
    for (const pid of players) {
      if (starterSet.has(pid)) {
        continue;
      }
      if (!result[pid]) {
        result[pid] = {
          playerId: pid,
          starts: 0,
          bench: 0,
          startedPositionsCounts: Array(positionsCount).fill(0),
          starterPointsSum: 0,
          benchPointsSum: 0,
        };
      }
      const pts = entry.players_points && entry.players_points[pid] != null ? entry.players_points[pid] : 0;
      result[pid].bench += 1;
      result[pid].benchPointsSum += pts;
    }
  }
  return result;
} 