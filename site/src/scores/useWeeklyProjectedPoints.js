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

export default function useWeeklyProjectedPoints(season, week) {
  return useWeeklyProjectedPointsState(season, week).byId;
}
