import { useEffect, useMemo, useState } from 'react';
import {
  HPROJ_LIST_ITERATIONS,
  hprojPlayerPositions,
  simulateTeamHproj,
} from '../scores/hprojTeamSim';
import { maskByes } from '../playoffs/playoffHprojOdds';

const MIN_FOCUS_PROJECTIONS = 40;

function rosterById(rosters, id) {
  if (!Array.isArray(rosters) || id == null) return null;
  return rosters.find((r) => r && String(r.roster_id) === String(id)) || null;
}

function weekMap(source, week) {
  if (!source || week == null) return {};
  return source[week] || source[String(week)] || {};
}

function p50ForRoster(roster, { season, week, playersData, projectedPtsById }) {
  if (!roster || !playersData || !projectedPtsById) return null;
  const playerIds = roster.players || [];
  const result = simulateTeamHproj({
    playerIds,
    projectedPtsById,
    playerPositions: hprojPlayerPositions(playerIds, playersData),
    iterations: HPROJ_LIST_ITERATIONS,
    seed: `${roster.roster_id}-${season}-${week}`,
  });
  return result.players > 0 ? result.p50.total : null;
}

function projectionsForWeek({
  week,
  remainingByWeek,
  fallbackProjectedPts,
  labelsByWeek,
}) {
  const labels = weekMap(labelsByWeek, week);
  const raw = weekMap(remainingByWeek, week);
  const masked = maskByes(raw, { labels });
  const usable = Object.keys(masked).length;
  if (usable >= MIN_FOCUS_PROJECTIONS) return masked;
  return maskByes(fallbackProjectedPts, { labels });
}

/**
 * Pregame HProj P50 for each remaining matchup week, keyed by week then roster.
 * Used for playoff H2H cumulative projections after the live week.
 */
export default function useMatchupRemainingHproj({
  season,
  weeks,
  team1Id,
  team2Id,
  rosters,
  playersData,
  remainingByWeek,
  remainingLoaded = false,
  fallbackProjectedPts = null,
  labelsByWeek = null,
  enabled = true,
}) {
  const weekKey = (Array.isArray(weeks) ? weeks : [])
    .map(Number)
    .filter((w) => Number.isFinite(w))
    .join(',');
  const ident = `${season}|${weekKey}|${team1Id}|${team2Id}`;
  const [byWeek, setByWeek] = useState({});
  const [settled, setSettled] = useState(false);

  const remainingSig = useMemo(() => {
    if (!weekKey) return '';
    return weekKey.split(',').map((week) => {
      const map = weekMap(remainingByWeek, week);
      return `${week}:${Object.keys(map).length}`;
    }).join('|');
  }, [weekKey, remainingByWeek]);

  useEffect(() => {
    setByWeek({});
    setSettled(false);
  }, [ident]);

  useEffect(() => {
    if (!weekKey) {
      setByWeek({});
      setSettled(true);
      return undefined;
    }
    if (!enabled) {
      setSettled(false);
      return undefined;
    }
    if (!remainingLoaded || !Array.isArray(rosters) || !playersData) {
      setSettled(false);
      return undefined;
    }

    let cancelled = false;
    const timeoutId = setTimeout(() => {
      if (cancelled) return;
      const left = rosterById(rosters, team1Id);
      const right = rosterById(rosters, team2Id);
      const next = {};
      for (const week of weekKey.split(',').map(Number)) {
        const projectedPtsById = projectionsForWeek({
          week,
          remainingByWeek,
          fallbackProjectedPts,
          labelsByWeek,
        });
        const weekVals = {};
        const leftP50 = p50ForRoster(left, { season, week, playersData, projectedPtsById });
        const rightP50 = p50ForRoster(right, { season, week, playersData, projectedPtsById });
        if (left && leftP50 != null) weekVals[String(left.roster_id)] = leftP50;
        if (right && rightP50 != null) weekVals[String(right.roster_id)] = rightP50;
        next[week] = weekVals;
      }
      if (!cancelled) {
        setByWeek(next);
        setSettled(true);
      }
    }, 0);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [
    enabled,
    weekKey,
    remainingLoaded,
    remainingSig,
    remainingByWeek,
    fallbackProjectedPts,
    labelsByWeek,
    rosters,
    playersData,
    season,
    team1Id,
    team2Id,
  ]);

  return { byWeek, settled };
}
