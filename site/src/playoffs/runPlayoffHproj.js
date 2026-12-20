/**
 * Build the remaining-season HProj field and replay it.
 * Weeks 1–14 decide the top 4. Weeks 15–17 decide the champion.
 * A live current week locks finished games and scales in-progress ones.
 * Finished playoff weeks stay at their actual best-ball totals.
 */

import { PLAYOFF_FORMATS, playoffFormatForSeason } from '../scenarios/playoffStandings';
import { REG_SEASON_WEEKS } from '../scenarios/simulatorLineup';
import { PLAYOFF_LAST_WEEK } from './playoffHprojOdds';
import { computeProjectedPointsMap } from '../scores/projectionScoring';
import { getGameDisplayForTeam, mapPlayersToGames } from '../scores/GamesParser';
import { mergeEspnStatLinesIntoLabels } from '../scores/overlayEspnLiveScores';
import {
  hprojPlayerPositions,
  liveScaleFromInProgressGames,
  lockedPtsFromCompletedGames,
  simulateTeamHproj,
  weekHasStartedGames,
} from '../scores/hprojTeamSim';
import { collectOutPlayerIds } from '../scores/liveOutlook';
import { StartSitSort } from '../players/StartSitDecider';
import { getWeekScoreBreakdown } from '../scores/ScoresParser';
import { bestBallTotalsThrough } from '../home/playoffHomeField';
import {
  PLAYOFF_SPOTS,
  opponentsFromProjections,
  resolveWeekProjection,
  simulatePlayoffField,
  summarizeSamples,
  sumBankedPoints,
} from './playoffHprojOdds';

export const PLAYOFF_WEEK_DRAWS = 640;
export const PLAYOFF_SEASON_ITERS = 8000;

function yieldToPaint() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function rosterPlayerIds(roster) {
  return (roster?.players || []).filter((id) => id && String(id) !== '0');
}

function weekBestBallTotals(weeksData, players, idMap, week) {
  const end = bestBallTotalsThrough(weeksData, players, idMap, week);
  const before = week > 1 ? bestBallTotalsThrough(weeksData, players, idMap, week - 1) : {};
  const out = {};
  for (const rid of Object.keys(end || {})) {
    const pts = (Number(end[rid]) || 0) - (Number(before[rid] ?? before[String(rid)]) || 0);
    out[rid] = Math.round(pts * 10) / 10;
  }
  return out;
}

function liveLocks(score, labels, outIds, lockOpts) {
  const fromGames = lockedPtsFromCompletedGames(score, labels, lockOpts);
  if (score || !outIds) return fromGames;
  const locks = { ...fromGames };
  for (const id of outIds) locks[String(id)] = 0;
  return locks;
}

async function labelsForPlayers(
  playerIds,
  playersData,
  playerIdMap,
  scoreboard,
  espnStatLines = null,
  playersTeamMap = null,
) {
  if (!scoreboard) return {};
  const mapping = await mapPlayersToGames(
    playerIds,
    playersData,
    playerIdMap,
    scoreboard,
    playersTeamMap,
  );
  const labels = {};
  for (const pid of playerIds) {
    const item = mapping[pid] || mapping[String(pid)];
    const ev = item && item.event;
    const teamForWeek = item && item.team;
    const display = ev
      ? getGameDisplayForTeam(ev, teamForWeek)
      : { text: 'BYE', live: false, completed: false };
    const eventId = ev && ev.id != null ? String(ev.id) : (display.eventId || null);
    labels[String(pid)] = { ...display, team: teamForWeek || null, eventId };
  }
  return espnStatLines ? mergeEspnStatLinesIntoLabels(labels, espnStatLines) : labels;
}

/**
 * @param {object} input
 * @param {Array} input.rosters
 * @param {Array} input.weeksData
 * @param {object} input.playersData
 * @param {object} input.playerIdMap
 * @param {object} input.scoring
 * @param {object} [input.injuriesMap]
 * @param {object} [input.espnStatLines]
 * @param {Record<number, Record<string, string>>} [input.playersTeamMapByWeek]
 * @param {Array<{ week: number, byPlayerId: object, scoreboard: object|null }>} input.weekBundles
 * @param {number} input.bankedThrough
 * @param {number} [input.playoffBankedThrough]
 * @param {number} input.currentWeek
 * @param {number} [input.draws]
 * @param {number} [input.iterations]
 * @param {(label: string) => void} [input.onProgress]
 * @param {() => boolean} [input.cancelled]
 */
export async function runPlayoffHproj(input) {
  const rosters = (input.rosters || []).filter((r) => r && r.roster_id != null);
  const bankedThrough = Math.max(0, Math.min(REG_SEASON_WEEKS, Number(input.bankedThrough) || 0));
  const playoffBankedThrough = Math.max(
    REG_SEASON_WEEKS,
    Math.min(PLAYOFF_LAST_WEEK, Number(input.playoffBankedThrough) || REG_SEASON_WEEKS),
  );
  const currentWeek = Number(input.currentWeek) || bankedThrough;
  const draws = Math.max(40, Number(input.draws) || PLAYOFF_WEEK_DRAWS);
  const iterations = Math.max(1, Number(input.iterations) || PLAYOFF_SEASON_ITERS);
  const cancelled = input.cancelled || (() => false);
  const onProgress = input.onProgress || (() => {});
  const playersData = input.playersData || {};
  const playerIdMap = input.playerIdMap || {};
  const scoring = input.scoring || {};
  const injuriesMap = input.injuriesMap || {};
  const espnStatLines = input.espnStatLines || null;
  const playersTeamMapByWeek = input.playersTeamMapByWeek || {};

  const allIds = [];
  const seen = new Set();
  for (const roster of rosters) {
    for (const id of rosterPlayerIds(roster)) {
      const key = String(id);
      if (seen.has(key)) continue;
      seen.add(key);
      allIds.push(id);
    }
  }

  const allBundles = (input.weekBundles || []).slice().sort((a, b) => a.week - b.week);
  const regBundles = allBundles.filter(
    (bundle) => bundle && bundle.week > bankedThrough && bundle.week <= REG_SEASON_WEEKS,
  );
  const playoffBundles = allBundles.filter(
    (bundle) => bundle && bundle.week > REG_SEASON_WEEKS && bundle.week <= PLAYOFF_LAST_WEEK,
  );

  let baseline = {};
  const weekPlans = [];
  for (const bundle of regBundles) {
    if (cancelled()) return null;
    onProgress(`Reading week ${bundle.week} projections`);
    const rawMap = computeProjectedPointsMap(bundle.byPlayerId || {}, scoring);
    const opponents = opponentsFromProjections(bundle.byPlayerId);
    const labels = await labelsForPlayers(
      allIds,
      playersData,
      playerIdMap,
      bundle.scoreboard,
      bundle.week === currentWeek ? espnStatLines : null,
      playersTeamMapByWeek[bundle.week] || playersTeamMapByWeek[String(bundle.week)] || null,
    );
    const resolved = resolveWeekProjection({
      rawMap,
      baseline,
      labels,
      opponents,
      rosterIds: allIds,
    });
    baseline = resolved.baseline;
    const live = bundle.week === currentWeek && weekHasStartedGames(labels);
    weekPlans.push({
      week: bundle.week,
      map: resolved.map,
      labels,
      source: live ? 'live' : resolved.source,
      carried: resolved.source === 'carried',
    });
  }

  const playoffPlans = [];
  for (const bundle of playoffBundles) {
    if (cancelled()) return null;
    onProgress(`Reading week ${bundle.week} projections`);
    const rawMap = computeProjectedPointsMap(bundle.byPlayerId || {}, scoring);
    const opponents = opponentsFromProjections(bundle.byPlayerId);
    const labels = await labelsForPlayers(
      allIds,
      playersData,
      playerIdMap,
      bundle.scoreboard,
      bundle.week === currentWeek ? espnStatLines : null,
      playersTeamMapByWeek[bundle.week] || playersTeamMapByWeek[String(bundle.week)] || null,
    );
    const resolved = resolveWeekProjection({
      rawMap,
      baseline,
      labels,
      opponents,
      rosterIds: allIds,
    });
    baseline = resolved.baseline;
    const finished = bundle.week <= playoffBankedThrough;
    const live = !finished && bundle.week === currentWeek && weekHasStartedGames(labels);
    playoffPlans.push({
      week: bundle.week,
      map: resolved.map,
      labels,
      source: finished ? 'final' : (live ? 'live' : resolved.source),
      carried: !finished && resolved.source === 'carried',
    });
  }

  const livePlan = [...weekPlans, ...playoffPlans].find((plan) => plan.source === 'live');
  const liveWeek = livePlan ? livePlan.week : null;
  const currentScores = liveWeek
    ? (getWeekScoreBreakdown(input.weeksData, liveWeek, input.rosters) || {})
    : null;

  const liveWeekActualByRoster = {};
  if (liveWeek && currentScores && input.playersData && input.playerIdMap) {
    for (const roster of rosters) {
      const rid = roster.roster_id;
      const raw = currentScores[rid] || currentScores[String(rid)];
      if (!raw) continue;
      try {
        const computed = StartSitSort(
          raw,
          input.playersData,
          input.playerIdMap,
          null,
          null,
          null,
        );
        if (computed && typeof computed.starterTotal === 'number') {
          liveWeekActualByRoster[rid] = Math.round(computed.starterTotal * 10) / 10;
          liveWeekActualByRoster[String(rid)] = liveWeekActualByRoster[rid];
        }
      } catch (_) {
        /* use scoreboard entry fallback below */
      }
      if (liveWeekActualByRoster[rid] == null) {
        const entry = (input.weeksData?.[liveWeek - 1] || []).find(
          (e) => e && Number(e.roster_id) === Number(rid),
        );
        if (entry && typeof entry.points === 'number' && Number.isFinite(entry.points)) {
          liveWeekActualByRoster[rid] = Math.round(entry.points * 10) / 10;
          liveWeekActualByRoster[String(rid)] = liveWeekActualByRoster[rid];
        }
      }
    }
  }

  const playoffBankedByWeek = {};
  for (let week = REG_SEASON_WEEKS + 1; week <= playoffBankedThrough; week += 1) {
    playoffBankedByWeek[week] = weekBestBallTotals(
      input.weeksData,
      input.playersData,
      input.playerIdMap,
      week,
    );
  }

  const teamWeeks = rosters.map((roster) => ({
    roster,
    weeks: weekPlans.map((plan) => ({
      week: plan.week,
      source: plan.source,
      samples: [],
    })),
    playoffWeeks: playoffPlans.map((plan) => ({
      week: plan.week,
      source: plan.source,
      samples: [],
    })),
  }));

  async function simWeekPlan(plan, weekIndex, team, key) {
    if (cancelled()) return;
    const roster = team.roster;
    const playerIds = rosterPlayerIds(roster);
    const label = input.labelForRoster ? input.labelForRoster(roster) : `Roster ${roster.roster_id}`;
    onProgress(`Week ${plan.week} · ${label}`);
    const target = key === 'reg' ? team.weeks[weekIndex] : team.playoffWeeks[weekIndex];
    if (plan.source === 'final') {
      const weekTotals = playoffBankedByWeek[plan.week] || {};
      const pts = weekTotals[roster.roster_id] ?? weekTotals[String(roster.roster_id)] ?? 0;
      target.samples = [Math.round((Number(pts) || 0) * 10) / 10];
      return;
    }
    const live = plan.source === 'live';
    const outIds = live
      ? collectOutPlayerIds(playerIds, injuriesMap, playersData, playerIdMap)
      : null;
    const score = live && currentScores
      ? (currentScores[roster.roster_id] || currentScores[String(roster.roster_id)])
      : null;
    const lockOpts = { projectedPtsById: plan.map, outPlayerIds: outIds };
    const sim = simulateTeamHproj({
      playerIds,
      projectedPtsById: plan.map,
      playerPositions: hprojPlayerPositions(playerIds, playersData),
      lockedPtsById: live ? liveLocks(score, plan.labels, outIds, lockOpts) : null,
      liveScaleById: live && score
        ? liveScaleFromInProgressGames(score, plan.labels, lockOpts)
        : null,
      iterations: draws,
      seed: `playoff:${roster.roster_id}:w${plan.week}:${plan.source}`,
    });
    target.samples = sim.totals && sim.totals.length ? sim.totals : [0];
    await yieldToPaint();
  }

  for (let w = 0; w < weekPlans.length; w += 1) {
    const plan = weekPlans[w];
    for (const team of teamWeeks) {
      if (cancelled()) return null;
      await simWeekPlan(plan, w, team, 'reg');
    }
  }

  for (let w = 0; w < playoffPlans.length; w += 1) {
    const plan = playoffPlans[w];
    for (const team of teamWeeks) {
      if (cancelled()) return null;
      await simWeekPlan(plan, w, team, 'playoff');
    }
  }

  if (cancelled()) return null;
  onProgress('Replaying the rest of the season');
  await yieldToPaint();

  const season = Number(input.season) || null;
  const playoffFormat = playoffFormatForSeason(season);
  const bankedByRoster = bestBallTotalsThrough(
    input.weeksData,
    input.playersData,
    input.playerIdMap,
    bankedThrough,
  );
  const simTeams = teamWeeks.map((team) => ({
    id: team.roster.roster_id,
    pointsSoFar: bankedByRoster[team.roster.roster_id]
      ?? bankedByRoster[String(team.roster.roster_id)]
      ?? sumBankedPoints(input.weeksData, team.roster.roster_id, bankedThrough),
    weeks: team.weeks.map((week) => ({ samples: week.samples })),
    playoffWeeks: team.playoffWeeks.map((week) => ({ samples: week.samples })),
  }));
  const replaySeed = `playoff-field:${bankedThrough}:${weekPlans.map((plan) => plan.week).join(',')}:${playoffPlans.map((plan) => plan.week).join(',')}`;
  const field = simulatePlayoffField(simTeams, {
    iterations,
    spots: PLAYOFF_SPOTS,
    format: playoffFormat,
    seed: replaySeed,
  });

  const weekIndex = new Map(weekPlans.map((plan, index) => [index, plan]));
  const playoffMedianByRoster = new Map();
  for (const team of teamWeeks) {
    const rid = Number(team.roster.roster_id);
    const weekMedians = team.playoffWeeks.map((week) => summarizeSamples(week.samples));
    const playoffMedian15317 = Math.round(
      weekMedians.reduce((sum, week) => sum + week.p50, 0) * 10,
    ) / 10;
    playoffMedianByRoster.set(rid, playoffMedian15317);
    playoffMedianByRoster.set(String(rid), playoffMedian15317);
  }
  const formatMeta = PLAYOFF_FORMATS[playoffFormat] || PLAYOFF_FORMATS.cumulative;
  return {
    bankedThrough,
    bankedWeeksEnd: bankedThrough,
    liveWeek,
    currentWeek,
    iterations: field.iterations,
    spots: field.spots,
    playoffFormat,
    playoffFormatLabel: formatMeta.label,
    playoffBankedThrough,
    cutP50: field.cutP50,
    weeksLeft: weekPlans.length,
    weeks: weekPlans.map((plan) => ({
      week: plan.week,
      source: plan.source,
      carried: plan.carried,
    })),
    playoffWeeks: playoffPlans.map((plan) => ({
      week: plan.week,
      source: plan.source,
      carried: plan.carried,
    })),
    rows: field.rows.map((row) => ({
      ...row,
      rosterId: Number(row.id),
      liveWeekPts: liveWeek
        ? (liveWeekActualByRoster[row.id] ?? liveWeekActualByRoster[String(row.id)] ?? null)
        : null,
      playoffMedian15317: playoffMedianByRoster.get(row.id)
        ?? playoffMedianByRoster.get(String(row.id))
        ?? null,
      weeks: row.weeks.map((summary, index) => ({
        ...summary,
        week: weekIndex.get(index)?.week,
        source: weekIndex.get(index)?.source,
      })),
    })),
    simTeams,
    replaySeed,
  };
}
