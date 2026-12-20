import { useEffect, useMemo, useState } from 'react';
import {
  HPROJ_LIST_ITERATIONS,
  hprojMatchupWinProb,
  hprojPlayerPositions,
  liveScaleFromInProgressGames,
  lockedPtsFromCompletedGames,
  addHprojDraws,
  simulateTeamHproj,
  simulateTeamHprojDraws,
  weekHasStartedGames,
} from './hprojTeamSim';
import { collectOutPlayerIds } from './liveOutlook';
import { isFutureSeasonWeek } from './scoresLineupMode';

function rosterById(rosters, id) {
  if (!Array.isArray(rosters) || id == null) return null;
  return rosters.find((r) => r && String(r.roster_id) === String(id)) || null;
}

function liveMapsForRoster({
  roster,
  gamesStarted,
  weekScoresByRoster,
  playerGameLabels,
  projectedPtsById,
  injuriesMap,
  playersData,
  playerIdMap,
  futureWeek = false,
}) {
  if (!gamesStarted || !roster || !weekScoresByRoster) return null;
  const rid = roster.roster_id;
  const score = weekScoresByRoster[rid] || weekScoresByRoster[String(rid)];
  const outIds = collectOutPlayerIds(roster.players, injuriesMap, playersData, playerIdMap, {
    futureWeek,
    projectedPtsById,
  });
  const opts = { projectedPtsById, outPlayerIds: outIds };
  const locked = lockedPtsFromCompletedGames(score, playerGameLabels, opts);
  const liveScale = liveScaleFromInProgressGames(score, playerGameLabels, opts);
  if (!Object.keys(locked).length && !Object.keys(liveScale).length) return null;
  return { locked, liveScale };
}

function simOpts(roster, {
  season,
  week,
  playersData,
  projectedPtsById,
  liveMaps,
  live,
}) {
  const playerIds = roster.players || [];
  return {
    playerIds,
    projectedPtsById,
    playerPositions: hprojPlayerPositions(playerIds, playersData),
    iterations: HPROJ_LIST_ITERATIONS,
    lockedPtsById: live ? liveMaps?.locked : null,
    liveScaleById: live ? liveMaps?.liveScale : null,
    seed: `${roster.roster_id}-${season}-${week}${live ? '-live' : ''}`,
  };
}

function simTotals(roster, args) {
  if (!roster) return null;
  const result = simulateTeamHproj(simOpts(roster, args));
  return result.players > 0 ? result.totals : null;
}

function simDraws(roster, args) {
  if (!roster) return null;
  const result = simulateTeamHprojDraws(simOpts(roster, args));
  return result.players > 0 ? result.totals : null;
}

function extraWeeksSignature(extraWeeks) {
  if (!Array.isArray(extraWeeks) || extraWeeks.length === 0) return '';
  return extraWeeks.map((entry) => {
    const week = entry && entry.week;
    const count = entry && entry.projectedPtsById
      ? Object.keys(entry.projectedPtsById).length
      : 0;
    return `${week}:${count}`;
  }).join('|');
}

/**
 * HPROJ P(left outscores right) for a two-team matchup.
 * Uses live locks/scaling once any game has started.
 */
export default function useHprojMatchupWinProb({
  season,
  week,
  team1Id,
  team2Id,
  rosters,
  playersData,
  projectedPtsById,
  playerGameLabels = null,
  weekScoresByRoster = null,
  injuriesMap = null,
  playerIdMap = null,
  enabled = true,
  leftOffset = 0,
  rightOffset = 0,
  extraWeeks = null,
}) {
  const [winProb, setWinProb] = useState(null);
  const [settled, setSettled] = useState(false);
  const gamesStarted = weekHasStartedGames(playerGameLabels);
  const ident = `${season}|${week}|${team1Id}|${team2Id}`;
  const futureWeek = isFutureSeasonWeek(season, week);
  const extraSig = extraWeeksSignature(extraWeeks);

  const leftRoster = useMemo(() => rosterById(rosters, team1Id), [rosters, team1Id]);
  const rightRoster = useMemo(() => rosterById(rosters, team2Id), [rosters, team2Id]);

  const liveMapsSig = useMemo(() => {
    if (!enabled || !leftRoster || !rightRoster) return '';
    const args = {
      gamesStarted,
      weekScoresByRoster,
      playerGameLabels,
      projectedPtsById,
      injuriesMap,
      playersData,
      playerIdMap,
      futureWeek,
    };
    return JSON.stringify({
      left: liveMapsForRoster({ roster: leftRoster, ...args }),
      right: liveMapsForRoster({ roster: rightRoster, ...args }),
    });
  }, [
    enabled,
    leftRoster,
    rightRoster,
    gamesStarted,
    weekScoresByRoster,
    playerGameLabels,
    projectedPtsById,
    injuriesMap,
    playersData,
    playerIdMap,
    futureWeek,
  ]);

  useEffect(() => {
    setWinProb(null);
    setSettled(false);
  }, [ident]);

  useEffect(() => {
    if (!enabled) return undefined;
    if (!leftRoster || !rightRoster || !playersData) return undefined;
    if (!projectedPtsById || Object.keys(projectedPtsById).length === 0) {
      setWinProb(null);
      setSettled(true);
      return undefined;
    }

    let cancelled = false;
    let timeoutId = null;
    const maps = liveMapsSig ? JSON.parse(liveMapsSig) : { left: null, right: null };

    timeoutId = setTimeout(() => {
      if (cancelled) return;
      const extras = Array.isArray(extraWeeks) ? extraWeeks : [];
      const useDraws = extras.length > 0;
      const run = useDraws ? simDraws : simTotals;
      const leftPregame = run(leftRoster, {
        season, week, playersData, projectedPtsById, liveMaps: maps.left, live: false,
      });
      const rightPregame = run(rightRoster, {
        season, week, playersData, projectedPtsById, liveMaps: maps.right, live: false,
      });
      let left = gamesStarted && maps.left
        ? run(leftRoster, {
          season, week, playersData, projectedPtsById, liveMaps: maps.left, live: true,
        })
        : leftPregame;
      let right = gamesStarted && maps.right
        ? run(rightRoster, {
          season, week, playersData, projectedPtsById, liveMaps: maps.right, live: true,
        })
        : rightPregame;
      if (useDraws) {
        for (const extra of extras) {
          if (!extra || extra.week == null) continue;
          const extraArgs = {
            season,
            week: extra.week,
            playersData,
            projectedPtsById: extra.projectedPtsById,
            liveMaps: null,
            live: false,
          };
          left = addHprojDraws(left, simDraws(leftRoster, extraArgs));
          right = addHprojDraws(right, simDraws(rightRoster, extraArgs));
        }
      }
      if (!cancelled) {
        const add = (totals, offset) => {
          const n = Number(offset) || 0;
          if (!Array.isArray(totals) || !n) return totals;
          return totals.map((t) => t + n);
        };
        setWinProb(hprojMatchupWinProb(add(left, leftOffset), add(right, rightOffset)));
        setSettled(true);
      }
    }, 0);

    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [
    enabled,
    season,
    week,
    leftRoster,
    rightRoster,
    playersData,
    projectedPtsById,
    gamesStarted,
    liveMapsSig,
    leftOffset,
    rightOffset,
    extraSig,
    extraWeeks,
  ]);

  return { winProb, gamesStarted, settled };
}
