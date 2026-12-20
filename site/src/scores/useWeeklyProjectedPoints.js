import { useEffect, useState } from 'react';
import { getSleeperWeeklyProjections } from '../lookups/ProjectionsLookup';
import { fetchLeagueScoringSettings } from '../lookups/ScoringSettingsLookup';
import { computeProjectedPointsMap } from './projectionScoring';

/**
 * League-scored Sleeper weekly projections keyed by player_id.
 * Never throws; empty object on failure.
 */
export function useWeeklyProjectedPointsState(season, week) {
  const key = `${season}|${week}`;
  const [byId, setById] = useState({});
  const [loadedKey, setLoadedKey] = useState(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [proj, scoring] = await Promise.all([
          getSleeperWeeklyProjections(season, week),
          fetchLeagueScoringSettings(season),
        ]);
        if (cancelled) {
          return;
        }
        const raw = proj && proj.byPlayerId ? proj.byPlayerId : {};
        setById(computeProjectedPointsMap(raw, scoring));
      } catch (err) {
        console.warn('[sleeper-projections] failed to build projected points map', err && err.message ? err.message : err);
        if (!cancelled) {
          setById({});
        }
      } finally {
        if (!cancelled) {
          setLoadedKey(key);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [season, week, key]);

  return { byId, loaded: loadedKey === key };
}

/**
 * League-scored projections for several weeks, keyed by week number.
 * Empty `weeks` resolves immediately with an empty map.
 */
export function useProjectedPointsByWeek(season, weeks) {
  const weekKey = (Array.isArray(weeks) ? weeks : [])
    .map(Number)
    .filter((w) => Number.isFinite(w))
    .join(',');
  const key = `${season}|${weekKey}`;
  const [byWeek, setByWeek] = useState({});
  const [loadedKey, setLoadedKey] = useState(null);

  useEffect(() => {
    if (!weekKey) {
      setByWeek({});
      setLoadedKey(key);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const scoring = await fetchLeagueScoringSettings(season);
        const nums = weekKey.split(',').map(Number);
        const entries = await Promise.all(nums.map(async (week) => {
          const proj = await getSleeperWeeklyProjections(season, week);
          const raw = proj && proj.byPlayerId ? proj.byPlayerId : {};
          return [week, computeProjectedPointsMap(raw, scoring)];
        }));
        if (cancelled) {
          return;
        }
        const next = {};
        for (const [week, map] of entries) {
          next[week] = map;
        }
        setByWeek(next);
      } catch (err) {
        console.warn('[sleeper-projections] failed to build projected points by week', err && err.message ? err.message : err);
        if (!cancelled) {
          setByWeek({});
        }
      } finally {
        if (!cancelled) {
          setLoadedKey(key);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [season, weekKey, key]);

  return { byWeek, loaded: loadedKey === key };
}

export default function useWeeklyProjectedPoints(season, week) {
  return useWeeklyProjectedPointsState(season, week).byId;
}
