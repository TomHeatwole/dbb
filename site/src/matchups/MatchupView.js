import React, { useEffect, useState, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { fetchTeamData } from '../lookups/TeamLookup';
import { fetchScoresData } from '../lookups/ScoresLookup';
import { fetchPlayersData, fetchPlayerIdMap, getPlayerInfo } from '../lookups/PlayerLookup';
import { getWeekScoreBreakdown, getPlayerSeasonTotalsMap } from '../scores/ScoresParser';
import { StartSitSort } from '../players/StartSitDecider';
import { fetchNflScoreboard } from '../lookups/GamesLookup';
import { ensureEspnWeekBox } from '../lookups/EspnBoxScoreLookup';
import { mergeEspnStatLinesIntoLabels } from '../scores/overlayEspnLiveScores';
import { mapPlayersToGames, getGameDisplayForTeam, isScoreboardWeekComplete } from '../scores/GamesParser';
import { compactStatLineForDisplay } from '../scores/espnBoxScore';
import { CURRENT_YEAR, getCurrentNFLWeek, getCompletedWeeksCount } from '../utils/DateHelper';
import { STARTER_POSITION_NAMES } from '../utils/global_constants';
import useIsMobile from '../hooks/useIsMobile';
import MatchupWeekView from './MatchupWeekView';
import { fetchInjuriesForWeek, getInjuryAbbreviation } from '../lookups/InjuryLookup';
import { readPlayersSnapshot } from '../utils/database';
import { createLiveScoresPoller } from '../utils/livePolling';
import { getPlayerLogoUrl } from '../utils/playerLogo';
import LoadingState from '../LoadingState';
import PlayerWeeklyScores from '../players/PlayerWeeklyScores';
import PositionBadge from '../PositionBadge';
import { useMyCurrentRosterId, isMyRoster } from '../hooks/useAuthUser';
import { useProjectedPointsByWeek, useWeeklyProjectedPointsState } from '../scores/useWeeklyProjectedPoints';
import useLeagueHproj from '../scores/useLeagueHproj';
import useHprojMatchupWinProb from '../scores/useHprojMatchupWinProb';
import HprojHint from '../scores/HprojHint';
import MatchupWinProbLine from './MatchupWinProbLine';
import { computeWeeklyTotals } from './matchupWeekTotals';
import { resolveMatchupWinProbWeek, sumRange } from './matchupWinProbWeek';
import {
  priorActualFromWeekBlocks,
  projectedMatchupCumulative,
  rosterWeekProj,
  sumRosterRemainingProj,
} from './matchupProjectedTotals';
import useMatchupRemainingHproj from './useMatchupRemainingHproj';
import { maskByes } from '../playoffs/playoffHprojOdds';
import { hprojPageHref, ownerFirstNameCounts } from '../scores/hprojTeamSim';
import { HPROJ_ON_SCORES } from '../utils/featureToggles';
import { annotateProjectionSources } from '../scores/projectionScoring';

const MIN_FOCUS_PROJECTIONS = 40;

function attachPlayerProjections(breakdown, projectedPtsById, labels, injuriesCtx) {
  if (!breakdown || !projectedPtsById || Object.keys(projectedPtsById).length === 0) {
    return breakdown;
  }
  const annotated = annotateProjectionSources(breakdown, labels, projectedPtsById, injuriesCtx);
  if (!annotated) return breakdown;
  const restorePts = (original, next) => (next || []).map((player, index) => {
    const prev = original && original[index];
    if (!player || !prev) return player;
    return { ...player, pts: prev.pts };
  });
  return {
    ...breakdown,
    starters: restorePts(breakdown.starters, annotated.starters),
    bench: restorePts(breakdown.bench, annotated.bench),
  };
}

function fmtProjNum(n) {
  return Number(n).toFixed(1);
}

function resolveTeamMeta(teamData, rosterId) {
  if (rosterId == null) {
    return { teamName: '????', avatarUrl: null, isPlaceholder: true };
  }

  if (!teamData || !Array.isArray(teamData.rosters) || !Array.isArray(teamData.users)) {
    return { teamName: `Team ${rosterId}`, avatarUrl: null, isPlaceholder: false };
  }

  const roster = teamData.rosters.find(
    (r) => String(r.roster_id) === String(rosterId)
  );
  const user = roster
    ? teamData.users.find(
        (u) => String(u.user_id) === String(roster.owner_id)
      )
    : null;

  let teamName = `Team ${rosterId}`;
  if (user && user.metadata && user.metadata.team_name) {
    teamName = user.metadata.team_name;
  } else if (user && user.display_name) {
    teamName = `Team ${user.display_name}`;
  }

  const avatarUrl =
    (user &&
      (user.team_avatar_url ||
        user.user_avatar_url ||
        user.avatar_url)) ||
    null;

  return { teamName, avatarUrl, isPlaceholder: false };
}

function ownerDisplayName(teamData, rosterId) {
  if (!teamData || rosterId == null) return '';
  const roster = (teamData.rosters || []).find((r) => String(r.roster_id) === String(rosterId));
  const user = roster && (teamData.users || []).find((u) => String(u.user_id) === String(roster.owner_id));
  return (user && user.display_name) || '';
}

/**
 * MatchupView
 *
 * Props:
 * - season: string | number (ESPN/Sleeper season identifier)
 * - team1Id: roster_id for the left team
 * - team2Id: roster_id for the right team
 * - week: number (single-week view; kept for backwards compatibility)
 * - weeks: array of numbers (optional) – if provided, render one MatchupWeekView
 *          per week and use the cumulative total across all weeks in the header.
 * - displaySeeds: boolean (optional) – if true, show seeds before team names
 * - seed1: number (optional) – seed for team1
 * - seed2: number (optional) – seed for team2
 * - expandedWeeksOverride: number[] (optional) – list of week numbers that
 *   should be expanded by default on initial render; when provided, this
 *   overrides the “expand current NFL week” behavior.
 */
function MatchupView({
  season,
  team1Id,
  team2Id,
  week,
  weeks = null,
  displaySeeds = false,
  seed1 = null,
  seed2 = null,
  expandedWeeksOverride = null,
  preloadedTeamData = null,
  preloadedWeeksData = null,
  preloadedPlayersData = null,
  preloadedPlayerIdMap = null,
  playoffBufferAmount = 0,
  playoffBufferSide = null,
  bufferLabel = null,
  bufferLeftText = null,
  bufferRightText = null,
  headerLeftOverride = null,
  headerRightOverride = null,
  headerPriorLeft = null,
  headerPriorRight = null,
  highlightMode = 'default', // 'default' | 'weekly' | 'seasonFinalOnly'
  highlightThreshold = null,
  bufferPlacement = 'before',
  winProbLeftOffset = 0,
  winProbRightOffset = 0,
  winProbScope = 'week',
  onWinProbScopeChange = null,
}) {
  const myRosterId = useMyCurrentRosterId();
  const [teamData, setTeamData] = useState(preloadedTeamData || null);
  const [weeksParsedData, setWeeksParsedData] = useState(preloadedWeeksData || null);
  const [playersData, setPlayersData] = useState(preloadedPlayersData || null);
  const [playerIdMap, setPlayerIdMap] = useState(preloadedPlayerIdMap || null);
  const [playerGameLabelsByWeek, setPlayerGameLabelsByWeek] = useState({});
  const [espnStatLines, setEspnStatLines] = useState({});
  const overlayCtxRef = useRef({});
  const [weekCompleteByGames, setWeekCompleteByGames] = useState({});
  const [injuriesByWeek, setInjuriesByWeek] = useState({});
  const [loadingTeams, setLoadingTeams] = useState(true);
  const [loadingScores, setLoadingScores] = useState(true);
  const [error, setError] = useState(null);
  const [scoresError, setScoresError] = useState(null);
  const [gridExpandedByWeek, setGridExpandedByWeek] = useState({});
  const expandedOverrideKey = Array.isArray(expandedWeeksOverride)
    ? `override:${expandedWeeksOverride.map((w) => Number(w)).join(',')}`
    : 'auto';
  const expandedOverrideKeyRef = useRef(expandedOverrideKey);
  const [playersTeamMapByWeek, setPlayersTeamMapByWeek] = useState({});
  const [selectedPlayer, setSelectedPlayer] = useState(null);
  const [internalWinProbScope, setInternalWinProbScope] = useState('season');
  const [labelsReadyKey, setLabelsReadyKey] = useState(null);
  const [injuriesReadyKey, setInjuriesReadyKey] = useState(null);
  const [teamMapReadyKey, setTeamMapReadyKey] = useState(null);
  const [projOpenForKey, setProjOpenForKey] = useState(null);

  const isMobileView = useIsMobile();
  const isCurrentSeason = String(season) === String(CURRENT_YEAR);
  const currentWeekNum = getCurrentNFLWeek();

  useEffect(() => {
    setEspnStatLines({});
  }, [currentWeekNum]);

  const effectiveWeeks = useMemo(() => {
    if (Array.isArray(weeks) && weeks.length > 0) {
      return weeks;
    }
    if (week != null) {
      return [week];
    }
    return [];
  }, [weeks, week]);
  const hasAnyWeeks = effectiveWeeks.length > 0;

  const isSingleWeekWithNoWeeksProp =
    effectiveWeeks.length === 1 &&
    !(Array.isArray(weeks) && weeks.length > 0);

  const playerSeasonTotalsMap = useMemo(() => {
    return getPlayerSeasonTotalsMap(weeksParsedData);
  }, [weeksParsedData]);
  const currentWeekScores = useMemo(
    () => (weeksParsedData ? getWeekScoreBreakdown(weeksParsedData, currentWeekNum, teamData?.rosters) : null),
    [weeksParsedData, currentWeekNum, teamData],
  );
  const labelsByWeek = useMemo(() => {
    const base = playerGameLabelsByWeek || {};
    if (!espnStatLines || !Object.keys(espnStatLines).length) return base;
    const next = { ...base };
    next[currentWeekNum] = mergeEspnStatLinesIntoLabels(
      next[currentWeekNum] || {},
      espnStatLines,
    );
    return next;
  }, [playerGameLabelsByWeek, espnStatLines, currentWeekNum]);
  const currentWeekLabels = (labelsByWeek && labelsByWeek[currentWeekNum]) || {};
  const currentProj = useWeeklyProjectedPointsState(season, currentWeekNum);
  const projectedPtsById = currentProj.byId;
  const winProbWeek = useMemo(
    () => resolveMatchupWinProbWeek(effectiveWeeks, currentWeekNum),
    [effectiveWeeks, currentWeekNum],
  );
  const focusProj = useWeeklyProjectedPointsState(
    season,
    winProbWeek != null ? winProbWeek : currentWeekNum,
  );
  const focusWeekProjectedPts = focusProj.byId;
  const winProbProjectedPts = useMemo(() => {
    if (winProbWeek == null || Number(winProbWeek) === Number(currentWeekNum)) {
      return projectedPtsById;
    }
    const count = Object.keys(focusWeekProjectedPts || {}).length;
    return count >= MIN_FOCUS_PROJECTIONS ? focusWeekProjectedPts : projectedPtsById;
  }, [winProbWeek, currentWeekNum, projectedPtsById, focusWeekProjectedPts]);
  const winProbScores = useMemo(
    () => (weeksParsedData && winProbWeek != null
      ? getWeekScoreBreakdown(weeksParsedData, winProbWeek, teamData?.rosters)
      : null),
    [weeksParsedData, winProbWeek, teamData],
  );
  const winProbLabels = (winProbWeek != null && labelsByWeek)
    ? (labelsByWeek[winProbWeek] || {})
    : {};
  const currentWeekInjuries = (injuriesByWeek && injuriesByWeek[currentWeekNum]) || {};
  const winProbInjuries = (winProbWeek != null && injuriesByWeek)
    ? (injuriesByWeek[winProbWeek] || {})
    : {};
  const hprojEnabled = HPROJ_ON_SCORES && isCurrentSeason;
  const winProbIsCurrentWeek = winProbWeek != null
    && Number(winProbWeek) === Number(currentWeekNum);
  const parentControlsWinProbScope = typeof onWinProbScopeChange === 'function';
  const autoWeekTotals1 = useMemo(
    () => (parentControlsWinProbScope
      ? {}
      : computeWeeklyTotals(weeksParsedData, playersData, playerIdMap, team1Id, effectiveWeeks)),
    [parentControlsWinProbScope, weeksParsedData, playersData, playerIdMap, team1Id, effectiveWeeks],
  );
  const autoWeekTotals2 = useMemo(
    () => (parentControlsWinProbScope
      ? {}
      : computeWeeklyTotals(weeksParsedData, playersData, playerIdMap, team2Id, effectiveWeeks)),
    [parentControlsWinProbScope, weeksParsedData, playersData, playerIdMap, team2Id, effectiveWeeks],
  );
  const matchupWindowStart = useMemo(() => {
    const nums = effectiveWeeks.map(Number).filter((w) => Number.isFinite(w));
    return nums.length ? Math.min(...nums) : null;
  }, [effectiveWeeks]);
  const autoPriorEnd = winProbWeek != null ? winProbWeek - 1 : null;
  const autoHasPrior = !parentControlsWinProbScope
    && matchupWindowStart != null
    && autoPriorEnd != null
    && autoPriorEnd >= matchupWindowStart;
  const remainingWinProbWeeks = useMemo(() => {
    if (winProbWeek == null) return [];
    return effectiveWeeks
      .map(Number)
      .filter((w) => Number.isFinite(w) && w > Number(winProbWeek))
      .sort((a, b) => a - b);
  }, [effectiveWeeks, winProbWeek]);
  const remainingProj = useProjectedPointsByWeek(
    season,
    hprojEnabled ? remainingWinProbWeeks : [],
  );
  const autoLeft = autoHasPrior ? sumRange(autoWeekTotals1, matchupWindowStart, autoPriorEnd) : 0;
  const autoRight = autoHasPrior ? sumRange(autoWeekTotals2, matchupWindowStart, autoPriorEnd) : 0;
  const bufferLeft = playoffBufferSide === 'left' ? (Number(playoffBufferAmount) || 0) : 0;
  const bufferRight = playoffBufferSide === 'right' ? (Number(playoffBufferAmount) || 0) : 0;
  const hasBufferOffset = bufferLeft > 0 || bufferRight > 0;
  const autoHasRemaining = !parentControlsWinProbScope && remainingWinProbWeeks.length > 0;
  const showInternalWinProbToggle = !parentControlsWinProbScope
    && (autoHasPrior || hasBufferOffset || autoHasRemaining);
  const activeWinProbScope = parentControlsWinProbScope
    ? winProbScope
    : (showInternalWinProbToggle ? internalWinProbScope : 'week');
  const activeWinProbScopeChange = parentControlsWinProbScope
    ? onWinProbScopeChange
    : (showInternalWinProbToggle ? setInternalWinProbScope : null);
  const hprojWeek = winProbWeek != null ? winProbWeek : currentWeekNum;
  const projGateKey = `${season}|${team1Id}|${team2Id}|${hprojWeek}`;
  const labelsReady = labelsReadyKey === projGateKey;
  const injuriesReady = injuriesReadyKey === projGateKey;
  const teamMapReady = teamMapReadyKey === projGateKey || !isCurrentSeason || !hasAnyWeeks;
  const focusWeekDistinct = winProbWeek != null && Number(winProbWeek) !== Number(currentWeekNum);
  const projectionsLoaded = focusWeekDistinct
    ? focusProj.loaded && (Object.keys(focusProj.byId || {}).length >= MIN_FOCUS_PROJECTIONS || currentProj.loaded)
    : currentProj.loaded;
  const projGateOpen = projOpenForKey === projGateKey;
  const remainingHproj = useMatchupRemainingHproj({
    season,
    weeks: remainingWinProbWeeks,
    team1Id,
    team2Id,
    rosters: teamData?.rosters,
    playersData,
    remainingByWeek: remainingProj.byWeek,
    remainingLoaded: remainingProj.loaded,
    fallbackProjectedPts: winProbProjectedPts,
    labelsByWeek,
    enabled: hprojEnabled && projGateOpen && team1Id != null && team2Id != null,
  });
  const hprojProjectedPts = winProbWeek != null ? winProbProjectedPts : projectedPtsById;
  const hprojLabels = winProbWeek != null ? winProbLabels : currentWeekLabels;
  const hprojScores = winProbWeek != null ? winProbScores : currentWeekScores;
  const hprojInjuries = winProbWeek != null ? winProbInjuries : currentWeekInjuries;
  const remainingWinProbReady = remainingWinProbWeeks.length === 0 || remainingProj.loaded;
  const extraWinProbWeeks = useMemo(() => {
    if (activeWinProbScope !== 'season' || remainingWinProbWeeks.length === 0 || !remainingProj.loaded) {
      return null;
    }
    return remainingWinProbWeeks.map((w) => {
      const labels = (labelsByWeek && labelsByWeek[w]) || {};
      const raw = remainingProj.byWeek[w] || remainingProj.byWeek[String(w)] || {};
      const masked = maskByes(raw, { labels });
      const usable = Object.keys(masked).length;
      const fallback = maskByes(winProbProjectedPts, { labels });
      return {
        week: w,
        projectedPtsById: usable >= MIN_FOCUS_PROJECTIONS ? masked : fallback,
        playerGameLabels: labels,
        injuriesMap: (injuriesByWeek && injuriesByWeek[w]) || {},
      };
    });
  }, [
    activeWinProbScope,
    remainingWinProbWeeks,
    remainingProj.loaded,
    remainingProj.byWeek,
    labelsByWeek,
    winProbProjectedPts,
    injuriesByWeek,
  ]);
  const priorityRosterIds = useMemo(
    () => [team1Id, team2Id].filter((id) => id != null),
    [team1Id, team2Id],
  );
  const {
    hprojByRoster,
    liveProjByRoster,
    gamesStarted: hprojGamesStarted,
    settled: hprojSettled,
  } = useLeagueHproj({
    season,
    week: hprojWeek,
    rosters: teamData?.rosters,
    playersData,
    projectedPtsById: hprojProjectedPts,
    playerGameLabels: hprojLabels,
    weekScoresByRoster: hprojScores,
    injuriesMap: hprojInjuries,
    playerIdMap,
    enabled: hprojEnabled && projGateOpen,
    priorityRosterIds,
  });
  const { winProb: matchupWinProb, gamesStarted: matchupWinLive, settled: winProbSettled } = useHprojMatchupWinProb({
    season,
    week: winProbWeek != null ? winProbWeek : currentWeekNum,
    team1Id,
    team2Id,
    rosters: teamData?.rosters,
    playersData,
    projectedPtsById: winProbProjectedPts,
    playerGameLabels: winProbLabels,
    weekScoresByRoster: winProbScores,
    injuriesMap: winProbInjuries,
    playerIdMap,
    enabled: hprojEnabled && projGateOpen && winProbWeek != null && team1Id != null && team2Id != null
      && (activeWinProbScope !== 'season' || remainingWinProbReady),
    leftOffset: activeWinProbScope === 'season'
      ? (Number(winProbLeftOffset) || 0) + autoLeft + bufferLeft
      : 0,
    rightOffset: activeWinProbScope === 'season'
      ? (Number(winProbRightOffset) || 0) + autoRight + bufferRight
      : 0,
    extraWeeks: extraWinProbWeeks,
  });
  overlayCtxRef.current = { playerIdMap, playersData };

  const hprojFirstNameCounts = useMemo(
    () => ownerFirstNameCounts(teamData?.rosters, teamData?.users),
    [teamData],
  );

  useEffect(() => {
    if (!hasAnyWeeks) {
      return;
    }
    const overrideChanged = expandedOverrideKeyRef.current !== expandedOverrideKey;
    expandedOverrideKeyRef.current = expandedOverrideKey;
    setGridExpandedByWeek((prev) => {
      const next = overrideChanged ? {} : { ...prev };
      const hasOverride = expandedOverrideKey.startsWith('override:');
      const overrideWeeks = hasOverride
        ? expandedOverrideKey.slice('override:'.length).split(',').filter(Boolean).map(Number)
        : [];
      effectiveWeeks.forEach((w) => {
        if (!Object.prototype.hasOwnProperty.call(next, w)) {
          if (hasOverride) {
            next[w] = overrideWeeks.some((ow) => ow === Number(w));
          } else {
            const isCurrentWeekForDisplay =
              isCurrentSeason && Number(w) === Number(currentWeekNum);
            next[w] = isCurrentWeekForDisplay;
          }
        }
      });

      // Remove any weeks that are no longer visible so state does not
      // accumulate stale entries over time.
      Object.keys(next).forEach((key) => {
        const numericKey = Number(key);
        const stillVisible = effectiveWeeks.some(
          (w) => Number(w) === numericKey
        );
        if (!stillVisible) {
          delete next[numericKey];
        }
      });

      return next;
    });
  }, [hasAnyWeeks, effectiveWeeks, isCurrentSeason, currentWeekNum, expandedOverrideKey]);

  useEffect(() => {
    let cancelled = false;

    async function loadTeams() {
      if (preloadedTeamData) {
        setTeamData(preloadedTeamData);
        setLoadingTeams(false);
        return;
      }
      setLoadingTeams(true);
      setError(null);
      try {
        const data = await fetchTeamData(season);
        if (!cancelled) {
          setTeamData(data);
        }
      } catch (e) {
        if (!cancelled) {
          setError('Failed to load team data');
        }
      } finally {
        if (!cancelled) {
          setLoadingTeams(false);
        }
      }
    }

    loadTeams();

    return () => {
      cancelled = true;
    };
  }, [season, preloadedTeamData]);

  // Load scores + player metadata for the given season
  useEffect(() => {
    let cancelled = false;
    async function loadScores() {
      if (!season) {
        return;
      }
      if (preloadedWeeksData && preloadedPlayerIdMap && preloadedPlayersData) {
        setWeeksParsedData(preloadedWeeksData);
        setPlayerIdMap(preloadedPlayerIdMap);
        setPlayersData(preloadedPlayersData);
        setLoadingScores(false);
        return;
      }
      setLoadingScores(true);
      setScoresError(null);
      try {
        const [weeksData, idMap] = await Promise.all([
          fetchScoresData(season),
          fetchPlayerIdMap()
        ]);
        if (cancelled) {
          return;
        }

        let players = null;
        try {
          const useRosters =
            teamData &&
            Array.isArray(teamData.rosters) &&
            String(season) === String(CURRENT_YEAR)
              ? teamData.rosters
              : null;
          players = await fetchPlayersData(
            useRosters || String(season)
          );
        } catch (_) {
          players = null;
        }

        if (cancelled) {
          return;
        }

        setWeeksParsedData(weeksData);
        setPlayerIdMap(idMap);
        setPlayersData(players);
      } catch (e) {
        if (!cancelled) {
          setWeeksParsedData(null);
          setPlayerIdMap(null);
          setPlayersData(null);
          setScoresError('Failed to load matchup scores');
        }
      } finally {
        if (!cancelled) {
          setLoadingScores(false);
        }
      }
    }
    loadScores();
    return () => {
      cancelled = true;
    };
  }, [season, teamData, preloadedWeeksData, preloadedPlayerIdMap, preloadedPlayersData]);

  // Build per-player game labels (matchup info) for this week, using only these two teams
  useEffect(() => {
    if (!weeksParsedData || !playersData || !playerIdMap || !hasAnyWeeks) {
      setPlayerGameLabelsByWeek({});
      setWeekCompleteByGames({});
      return;
    }
    let cancelled = false;
    const acceptLabels = teamMapReady;
    const seasonYear = Number(season);
    async function loadLabels() {
      const nextLabelsByWeek = {};
      const nextWeekCompleteByGames = {};

      for (let i = 0; i < effectiveWeeks.length; i += 1) {
        const w = effectiveWeeks[i];
        const weekIdx = Number(w) - 1;
        const weekArr = Array.isArray(weeksParsedData)
          ? weeksParsedData[weekIdx]
          : null;
        if (!Array.isArray(weekArr)) {
          // No data for this week
          // eslint-disable-next-line no-continue
          continue;
        }
        const playerIdSet = new Set();
        weekArr.forEach((entry) => {
          if (!entry || entry.roster_id == null) {
            return;
          }
          let playersArray = entry.players;
          // If players array is empty/missing, fall back to roster data
          if ((!playersArray || playersArray.length === 0) && teamData && Array.isArray(teamData.rosters)) {
            const roster = teamData.rosters.find(r => r && Number(r.roster_id) === Number(entry.roster_id));
            if (roster && Array.isArray(roster.players)) {
              playersArray = roster.players;
            }
          }
          if (Array.isArray(playersArray)) {
            playersArray.forEach((pid) => {
              if (pid) {
                playerIdSet.add(pid);
              }
            });
          }
        });
        const playerIds = Array.from(playerIdSet);
        if (!playerIds.length) {
          // eslint-disable-next-line no-continue
          continue;
        }

        try {
          const overrideTeamMap =
            String(season) === String(CURRENT_YEAR) &&
            playersTeamMapByWeek &&
            playersTeamMapByWeek[w]
              ? playersTeamMapByWeek[w]
              : null;
          // eslint-disable-next-line no-await-in-loop
          const json = await fetchNflScoreboard(seasonYear, w);
          if (cancelled) {
            return;
          }
          try {
            nextWeekCompleteByGames[w] = isScoreboardWeekComplete(json);
          } catch (_) {
            nextWeekCompleteByGames[w] = false;
          }
          const boxPromise = ensureEspnWeekBox({
            season,
            week: w,
            scoreboard: json,
            playerIdMap,
            playersData,
          }).catch(() => null);
          // eslint-disable-next-line no-await-in-loop
          const mapping = await mapPlayersToGames(
            playerIds,
            playersData,
            playerIdMap,
            json,
            overrideTeamMap
          );
          const labels = {};
          for (let j = 0; j < playerIds.length; j += 1) {
            const pid = playerIds[j];
            const item = mapping[pid];
            const ev = item && item.event;
            const teamForWeek = item && item.team;
            const d = ev
              ? getGameDisplayForTeam(ev, teamForWeek)
              : { text: 'BYE', live: false, completed: false, eventId: null };
            labels[pid] = { ...d, team: teamForWeek || null };
          }
          const box = await boxPromise;
          Object.assign(labels, mergeEspnStatLinesIntoLabels(labels, (box && box.statLines) || {}));
          if (Number(w) === Number(currentWeekNum) && box && box.statLines) {
            setEspnStatLines(box.statLines);
          }
          nextLabelsByWeek[w] = labels;
        } catch (e) {
          nextLabelsByWeek[w] = {};
          nextWeekCompleteByGames[w] = false;
        }
      }

      if (!cancelled) {
        setPlayerGameLabelsByWeek(nextLabelsByWeek);
        setWeekCompleteByGames(nextWeekCompleteByGames);
        if (acceptLabels) setLabelsReadyKey(projGateKey);
      }
    }

    loadLabels();

    return () => {
      cancelled = true;
    };
  }, [
    season,
    hasAnyWeeks,
    effectiveWeeks,
    weeksParsedData,
    playersData,
    playerIdMap,
    playersTeamMapByWeek,
    team1Id,
    team2Id,
    teamData,
    currentWeekNum,
    teamMapReady,
    projGateKey,
  ]);

  // Load per-player team mapping from weekly players snapshot for each
  // effective week (current season only), so we can override historical
  // team inference and always use the correct team for 2025 matchups.
  useEffect(() => {
    if (!hasAnyWeeks || !isCurrentSeason) {
      setPlayersTeamMapByWeek({});
      setTeamMapReadyKey(projGateKey);
      return;
    }
    let cancelled = false;
    async function loadPlayersTeamMaps() {
      const next = {};
      for (let i = 0; i < effectiveWeeks.length; i += 1) {
        const w = effectiveWeeks[i];
        try {
          // eslint-disable-next-line no-await-in-loop
          const snap = await readPlayersSnapshot(String(season), Number(w));
          if (cancelled) {
            return;
          }
          const data =
            snap && snap.snapshot && snap.snapshot.data
              ? snap.snapshot.data
              : null;
          if (!data) {
            // eslint-disable-next-line no-continue
            continue;
          }
          const mapForWeek = {};
          Object.entries(data).forEach(([pid, pinfo]) => {
            const abbr =
              pinfo &&
              (pinfo.team ||
                pinfo.team_abbr ||
                pinfo.team_abbreviation);
            if (abbr) {
              mapForWeek[String(pid)] = String(abbr);
            }
          });
          next[w] = mapForWeek;
        } catch (e) {
          // Ignore snapshot errors for this week; leave it unmapped.
        }
      }
      if (!cancelled) {
        setPlayersTeamMapByWeek(next);
        setTeamMapReadyKey(projGateKey);
      }
    }
    loadPlayersTeamMaps();
    return () => {
      cancelled = true;
    };
  }, [season, hasAnyWeeks, effectiveWeeks, isCurrentSeason, projGateKey]);

  // Load injuries per week for all effective weeks so we can show injury
  // badges next to player names in the matchup view, similar to ScoresView.
  useEffect(() => {
    if (!hasAnyWeeks || !playerIdMap) {
      setInjuriesByWeek({});
      return;
    }
    let cancelled = false;
    async function loadInjuries() {
      const next = {};
      for (let i = 0; i < effectiveWeeks.length; i += 1) {
        const w = effectiveWeeks[i];
        try {
          const isCurrentSeasonLocal = String(season) === String(CURRENT_YEAR);
          const currentWeekNum = getCurrentNFLWeek();
          const isPreviousWeek = isCurrentSeasonLocal ? Number(w) < currentWeekNum : true;

          let combined = {};

          if (isPreviousWeek) {
            try {
              // eslint-disable-next-line no-await-in-loop
              const snap = await readPlayersSnapshot(String(season), Number(w));
              const data = snap && snap.snapshot && snap.snapshot.data ? snap.snapshot.data : null;
              if (data && !cancelled) {
                const byPlayerId = {};
                for (const [pid, p] of Object.entries(data)) {
                  const status =
                    (p &&
                      (p.injury_status ||
                        p.injury_notes ||
                        (p.status &&
                          /out|pup|questionable|doubtful|suspended|ir|injured reserve|na/i.test(
                            p.status
                          )
                          ? p.status
                          : null))) ||
                    null;
                  if (status) {
                    byPlayerId[String(pid)] = String(status);
                  }
                }
                combined = byPlayerId;
              }
            } catch (_) {
              // fall through to file-based
            }
          }

          if (!combined || Object.keys(combined).length === 0) {
            // eslint-disable-next-line no-await-in-loop
            const m = await fetchInjuriesForWeek(season, w);
            if (cancelled) {
              return;
            }
            combined = { ...(m || {}) };
          }

          try {
            if (playerIdMap && typeof playerIdMap === 'object') {
              // Mirror the remapping logic from TeamScores: if we have an
              // injury keyed by ESPN ID, also expose it under the Sleeper ID.
              Object.entries(playerIdMap).forEach(([pid, mapping]) => {
                const espnId =
                  mapping &&
                  (mapping.espn_id ||
                    (mapping.metadata && mapping.metadata.espn_id));
                if (
                  espnId &&
                  combined[String(espnId)] &&
                  !combined[String(pid)]
                ) {
                  combined[String(pid)] = combined[String(espnId)];
                }
              });
            }
          } catch (_) {
            // ignore mapping errors; fall back to raw map
          }
          next[w] = combined;
        } catch (e) {
          next[w] = {};
        }
      }
      if (!cancelled) {
        setInjuriesByWeek(next);
        setInjuriesReadyKey(projGateKey);
      }
    }
    loadInjuries();
    return () => {
      cancelled = true;
    };
  }, [season, hasAnyWeeks, effectiveWeeks, playerIdMap, projGateKey]);

  useEffect(() => {
    if (projOpenForKey === projGateKey) return;
    if (labelsReady && injuriesReady && teamMapReady && projectionsLoaded) {
      setProjOpenForKey(projGateKey);
    }
  }, [projOpenForKey, projGateKey, labelsReady, injuriesReady, teamMapReady, projectionsLoaded]);

  // Live polling: when viewing a matchup that includes the current NFL week
  // in the current season, periodically refresh weeksParsedData using the
  // shared live polling helper so scores update while games are live.
  useEffect(() => {
    if (!isCurrentSeason || !hasAnyWeeks) {
      return;
    }
    const liveWeek = effectiveWeeks.find(
      (w) => Number(w) === Number(currentWeekNum)
    );
    if (!liveWeek) {
      return;
    }

    let cancelled = false;

    const poller = createLiveScoresPoller({
      season,
      week: liveWeek,
      forceOnStartAndFocus: true,
      forceWeeks: effectiveWeeks, // Pass all weeks we're displaying so they stay loaded
      getOverlayContext: () => overlayCtxRef.current,
      onData: ({ newWeeks, espnStatLines: nextLines }) => {
        if (cancelled || !Array.isArray(newWeeks)) {
          return;
        }
        setWeeksParsedData(newWeeks);
        if (nextLines && Object.keys(nextLines).length) {
          setEspnStatLines(nextLines);
        }
      },
    });

    poller.start();

    return () => {
      cancelled = true;
      poller.stop();
    };
  }, [season, isCurrentSeason, currentWeekNum, hasAnyWeeks, effectiveWeeks]);

  function formatPlayerNameForDisplay(nameOrId) {
    const raw = nameOrId;
    if (!isMobileView) {
      return raw;
    }
    if (typeof raw !== 'string') {
      return raw;
    }
    const name = raw.trim();
    if (!name) {
      return raw;
    }
    const parts = name.split(/\s+/);
    const first = parts[0] || '';
    const last = parts.slice(1).join(' ') || '';
    if (!first && !last) {
      return raw;
    }
    const firstInitial = first ? `${first[0].toUpperCase()}.` : '';
    let lastShort = last;
    if (last && last.length > 15) {
      const hyphenIdx = last.indexOf('-');
      if (hyphenIdx > 0) {
        const prefix = last.slice(0, Math.min(hyphenIdx + 3, last.length));
        lastShort = `${prefix}...`;
      } else {
        lastShort = `${last.slice(0, 12)}...`;
      }
    }
    return `${firstInitial} ${lastShort || ''}`.trim();
  }

  function makeRenderPlayerSideForWeek(weekNumber) {
    const labelsForWeek =
      (labelsByWeek && labelsByWeek[weekNumber]) || {};
    const isActiveWeekForDisplay =
      isCurrentSeason &&
      Number(weekNumber) === Number(currentWeekNum) &&
      !(weekCompleteByGames && weekCompleteByGames[weekNumber]);
    const injuriesForWeek =
      (injuriesByWeek && injuriesByWeek[weekNumber]) || {};
    const showCurrentInjuryForWeek =
      String(season) === String(CURRENT_YEAR) &&
      Number(weekNumber) >= Number(currentWeekNum);

    function renderInjuryBadge(playerId, info) {
      let status = null;
      if (
        !showCurrentInjuryForWeek &&
        injuriesForWeek &&
        playerId &&
        injuriesForWeek[String(playerId)]
      ) {
        status = injuriesForWeek[String(playerId)];
      } else if (showCurrentInjuryForWeek && info) {
        status =
          info.injury_status ||
          info.injury_notes ||
          (info.status &&
          /out|pup|questionable|doubtful|suspended|ir|injured reserve/i.test(
            info.status
          )
            ? info.status
            : null);
      }
      const ab = status ? getInjuryAbbreviation(status) : null;
      if (!ab) {
        return null;
      }
      const isRetired = ab === 'NA';
      const label = isRetired ? 'Retired 😂' : ab;
      const cls = isRetired
        ? 'injury-badge injury-badge--retired'
        : 'injury-badge';
      return (
        <span className={cls} title={status}>
          {label}
        </span>
      );
    }

    function renderPlayerSide(slot, align) {
      const isPlaceholderSide =
        (align === 'left' && leftIsPlaceholder) ||
        (align === 'right' && rightIsPlaceholder);

      if (isPlaceholderSide) {
        const gameCellClasses = [
          'team-scores-game-cell',
          'team-scores-game-cell--compact'
        ];
        return (
          <div className={`yoffs-matchup-player yoffs-matchup-player--${align}`}>
            <div className="yoffs-matchup-player-main">
              <span className="player-name">{'\u00A0'}</span>
              <span className="yoffs-matchup-player-pts">{'\u00A0'}</span>
            </div>
            <div className={gameCellClasses.join(' ')}>
              <div className="team-scores-game-text">{'\u00A0'}</div>
            </div>
          </div>
        );
      }

      if (!slot || !slot.id || String(slot.id) === '0') {
        return (
          <div className="yoffs-matchup-player yoffs-matchup-player--empty">
            <span className="yoffs-matchup-player-empty">—</span>
          </div>
        );
      }
      const info = getPlayerInfo(slot.id, playersData, playerIdMap);
      const gameObj =
        (labelsForWeek && labelsForWeek[slot.id]) ||
        { text: '', live: false, completed: false, eventId: null };
      const ptsVal = Number(slot.pts || 0);
      const showDash = !gameObj.live && !gameObj.completed && ptsVal === 0;
      const ptsText = showDash ? '-' : ptsVal.toFixed(1);

      const gameCellClasses = [
        'team-scores-game-cell',
        'team-scores-game-cell--compact'
      ];
      if (isActiveWeekForDisplay && gameObj.live) {
        gameCellClasses.push('team-scores-game-live');
      } else if (isActiveWeekForDisplay && gameObj.completed) {
        gameCellClasses.push('team-scores-game-completed');
      }

      const rawName = info && info.name ? info.name : (slot.id === '0' ? '\u00A0' : String(slot.id || ''));
      const playerName = formatPlayerNameForDisplay(rawName);
      const injuryBadge = renderInjuryBadge(slot.id, info);

      const playersTeamMapForWeek =
        (playersTeamMapByWeek && playersTeamMapByWeek[weekNumber]) || {};
      const snapshotTeam = playersTeamMapForWeek[String(slot.id)];
      const teamAbbr = snapshotTeam || gameObj.team || (info && (info.team || info.team_abbr)) || null;

      const avatarNode = (
        <img
          className="player-avatar player-avatar-style team-scores-player-img-margin"
          src={getPlayerLogoUrl(info && info.espn_photo_url)}
          alt={info && info.name ? info.name : ''}
        />
      );

      const nameNode = (
        <span className="player-name">
          {playerName}
          {info && info.position && !isMobileView ? <> <PositionBadge position={info.position} /></> : ''}
          {teamAbbr ? <span className="team-scores-game-cell team-scores-team-abbr">{teamAbbr}</span> : null}
          {injuryBadge}
        </span>
      );

      const pregameProj = typeof slot.projPts === 'number' && Number.isFinite(slot.projPts)
        ? slot.projPts
        : null;
      const liveProj = typeof slot.currentExpected === 'number' && Number.isFinite(slot.currentExpected)
        ? slot.currentExpected
        : null;
      const showLiveProj = slot.ptsSource === 'live' && liveProj != null;
      const showPregameProj = pregameProj != null && gameObj.text !== 'BYE';
      const projNums = (showPregameProj || showLiveProj) ? (
        <span className="yoffs-matchup-player-projs">
          {showPregameProj ? (
            <span className="yoffs-matchup-player-proj" title="Projection">{fmtProjNum(pregameProj)}</span>
          ) : null}
          {showLiveProj ? (
            <span className="yoffs-matchup-player-live" title="Live Proj">{fmtProjNum(liveProj)} LP</span>
          ) : null}
        </span>
      ) : null;

      const ptsNode = (
        <span className="yoffs-matchup-player-pts">
          <span className="yoffs-matchup-player-nums">
            <span className="yoffs-matchup-player-score">{ptsText}</span>
            {projNums}
          </span>
          {gameObj.statLine ? (
            <span
              className="scores-lineup-statline"
              title={gameObj.ptsFrom === 'espn' ? `Live ESPN · ${gameObj.statLine}` : gameObj.statLine}
            >
              {isMobileView ? compactStatLineForDisplay(gameObj.statLine) : gameObj.statLine}
            </span>
          ) : null}
        </span>
      );

      const isRight = align === 'right';

      return (
        <div
          className={`yoffs-matchup-player yoffs-matchup-player--${align} player-clickable`}
          onClick={() => info && setSelectedPlayer(info)}
        >
          <div className="yoffs-matchup-player-main">
            {isRight ? (
              <>
                {ptsNode}
                {nameNode}
                {avatarNode}
              </>
            ) : (
              <>
                {avatarNode}
                {nameNode}
                {ptsNode}
              </>
            )}
          </div>
          <div className={gameCellClasses.join(' ')}>
            <div className="team-scores-game-text">
              {gameObj && gameObj.eventId ? (
                <a
                  href={`https://www.espn.com/nfl/game/_/gameId/${gameObj.eventId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="team-scores-game-link"
                  onClick={(e) => e.stopPropagation()}
                >
                  {gameObj.text}
                </a>
              ) : (
                gameObj.text
              )}
            </div>
          </div>
        </div>
      );
    }

    return renderPlayerSide;
  }

  const isLoading = loadingTeams || loadingScores;

  if (isLoading) {
    return (
      <LoadingState
        className="yoffs-matchup-view"
        label="Loading matchup…"
        ariaLabel="Loading matchup"
      />
    );
  }

  if (error || scoresError) {
    return (
      <div className="yoffs-matchup-view-error">
        {error || scoresError}
      </div>
    );
  }

  const weekBlocks = effectiveWeeks.map((w) => {
    const breakdownByRoster = getWeekScoreBreakdown(weeksParsedData, w, teamData?.rosters) || {};
    const raw1 = breakdownByRoster[team1Id] || null;
    const raw2 = breakdownByRoster[team2Id] || null;

    const labelsForWeek =
      (labelsByWeek && labelsByWeek[w]) || {};
    
    const injuriesForWeek =
      (injuriesByWeek && injuriesByWeek[w]) || {};

    const remainingWeekMap = remainingProj.byWeek[w] || remainingProj.byWeek[String(w)] || null;
    const projMapForWeek = Number(w) === Number(currentWeekNum)
      ? projectedPtsById
      : (winProbWeek != null && Number(w) === Number(winProbWeek)
        ? focusWeekProjectedPts
        : remainingWeekMap);
    const projInjuries = {
      injuriesMap: injuriesForWeek,
      playersData,
      playerIdMap,
    };
    const sortWeek = (raw) => {
      if (!raw || !playersData || !playerIdMap) return null;
      const sorted = StartSitSort(raw, playersData, playerIdMap, labelsForWeek, injuriesForWeek, playerSeasonTotalsMap);
      return attachPlayerProjections(sorted, projMapForWeek, labelsForWeek, projInjuries);
    };
    const breakdown1 = sortWeek(raw1);
    const breakdown2 = sortWeek(raw2);

    const starters1 =
      breakdown1 && Array.isArray(breakdown1.starters)
        ? breakdown1.starters
        : [];
    const starters2 =
      breakdown2 && Array.isArray(breakdown2.starters)
        ? breakdown2.starters
        : [];
    const bench1 =
      breakdown1 && Array.isArray(breakdown1.bench) ? breakdown1.bench : [];
    const bench2 =
      breakdown2 && Array.isArray(breakdown2.bench) ? breakdown2.bench : [];

    const leftTotalValue =
      breakdown1 && typeof breakdown1.starterTotal === 'number'
        ? Number(breakdown1.starterTotal)
        : null;
    const rightTotalValue =
      breakdown2 && typeof breakdown2.starterTotal === 'number'
        ? Number(breakdown2.starterTotal)
        : null;

    const leftTotalText =
      leftTotalValue != null ? leftTotalValue.toFixed(1) : '—';
    const rightTotalText =
      rightTotalValue != null ? rightTotalValue.toFixed(1) : '—';

    // Compute Yet to Play / Live counts for the current NFL week if this
    // block corresponds to the current week.
    let isCurrentWeekBlock = false;
    let leftYetToPlayLabel = '';
    let leftLiveLabel = '';
    let rightYetToPlayLabel = '';
    let rightLiveLabel = '';

    if (
      isCurrentSeason &&
      Number(w) === Number(currentWeekNum) &&
      labelsByWeek &&
      !(weekCompleteByGames && weekCompleteByGames[w])
    ) {
      const labelsForActivity =
        labelsByWeek[w] || {};
      let leftActiveCount = 0;
      let leftYetToPlayCount = 0;
      let rightActiveCount = 0;
      let rightYetToPlayCount = 0;

      const leftSlots = [...starters1, ...bench1];
      const rightSlots = [...starters2, ...bench2];

      leftSlots.forEach((slot) => {
        const pid = slot && slot.id;
        if (!pid || String(pid) === '0') {
          return;
        }
        const label = labelsForActivity[pid];
        if (!label) {
          return;
        }
        const isLive = !!label.live;
        const isCompleted = !!label.completed;
        const isBye = label && label.text === 'BYE';
        if (isLive) {
          leftActiveCount += 1;
        } else if (!isCompleted && !isBye) {
          leftYetToPlayCount += 1;
        }
      });

      rightSlots.forEach((slot) => {
        const pid = slot && slot.id;
        if (!pid || String(pid) === '0') {
          return;
        }
        const label = labelsForActivity[pid];
        if (!label) {
          return;
        }
        const isLive = !!label.live;
        const isCompleted = !!label.completed;
        const isBye = label && label.text === 'BYE';
        if (isLive) {
          rightActiveCount += 1;
        } else if (!isCompleted && !isBye) {
          rightYetToPlayCount += 1;
        }
      });

      isCurrentWeekBlock = true;
      leftYetToPlayLabel = isMobileView
        ? `YTP ${leftYetToPlayCount}`
        : `Yet to Play: ${leftYetToPlayCount}`;
      leftLiveLabel = isMobileView
        ? `Live ${leftActiveCount}`
        : `Live: ${leftActiveCount}`;
      rightYetToPlayLabel = isMobileView
        ? `YTP ${rightYetToPlayCount}`
        : `Yet to Play: ${rightYetToPlayCount}`;
      rightLiveLabel = isMobileView
        ? `Live ${rightActiveCount}`
        : `Live: ${rightActiveCount}`;
    }

    return {
      weekNumber: w,
      breakdown1,
      breakdown2,
      starters1,
      starters2,
      bench1,
      bench2,
      leftTotalValue,
      rightTotalValue,
      leftTotalText,
      rightTotalText,
      renderPlayerSide: makeRenderPlayerSideForWeek(w),
      isCurrentWeekBlock,
      leftYetToPlayLabel,
      leftLiveLabel,
      rightYetToPlayLabel,
      rightLiveLabel
    };
  });

  const weekProjValue = (rosterId) => {
    if (!HPROJ_ON_SCORES || !isCurrentSeason || rosterId == null) return null;
    const live = liveProjByRoster[String(rosterId)];
    const hproj = hprojByRoster[String(rosterId)];
    const value = hprojGamesStarted
      ? (Number.isFinite(live) ? live : hproj)
      : hproj;
    return Number.isFinite(value) ? value : null;
  };
  const priorActual = (side) => {
    if (weekBlocks.length === 1 && (headerPriorLeft != null || headerPriorRight != null)) {
      const raw = side === 'left' ? headerPriorLeft : headerPriorRight;
      return Number(raw) || 0;
    }
    return priorActualFromWeekBlocks(weekBlocks, side, winProbWeek != null ? winProbWeek : currentWeekNum);
  };
  const remainingHprojReady = remainingWinProbWeeks.length === 0 || remainingHproj.settled;
  const showProjLoading = hprojEnabled
    && team1Id != null
    && team2Id != null
    && (!projGateOpen || !hprojSettled || !winProbSettled || !remainingHprojReady);
  const makeProjChip = (rosterId, value, {
    dotAfter = false,
    tipTitle = null,
    week = hprojWeek,
    variant = null,
  } = {}) => {
    if (showProjLoading) {
      return <span className="yoffs-matchup-skel yoffs-matchup-skel--chip" aria-hidden="true" />;
    }
    if (!Number.isFinite(value)) return null;
    const href = hprojPageHref(
      week,
      { rosterId, ownerName: ownerDisplayName(teamData, rosterId) },
      hprojFirstNameCounts,
    );
    if (!href) return null;
    return (
      <HprojHint
        href={href}
        value={value}
        size="sm"
        variant={variant || (hprojGamesStarted ? 'live' : 'hproj')}
        className="yoffs-matchup-week-proj"
        dotAfter={dotAfter}
        tipTitle={tipTitle}
      />
    );
  };
  const focusWeekInView = winProbWeek != null
    && weekBlocks.some((block) => Number(block.weekNumber) === Number(winProbWeek));
  const leftWeekVal = focusWeekInView ? weekProjValue(team1Id) : null;
  const rightWeekVal = focusWeekInView ? weekProjValue(team2Id) : null;
  const leftPrior = priorActual('left');
  const rightPrior = priorActual('right');
  const leftRemaining = remainingHprojReady
    ? sumRosterRemainingProj(remainingHproj.byWeek, team1Id, remainingWinProbWeeks)
    : null;
  const rightRemaining = remainingHprojReady
    ? sumRosterRemainingProj(remainingHproj.byWeek, team2Id, remainingWinProbWeeks)
    : null;
  const matchupWindowEnd = effectiveWeeks.length
    ? Math.max(...effectiveWeeks.map(Number).filter((w) => Number.isFinite(w)))
    : currentWeekNum;
  const matchupWindowStartForTip = effectiveWeeks.length
    ? Math.min(...effectiveWeeks.map(Number).filter((w) => Number.isFinite(w)))
    : currentWeekNum;
  const cumulativeTip = remainingWinProbWeeks.length > 0
    ? `Projected weeks ${matchupWindowStartForTip}–${matchupWindowEnd}: completed weeks plus remaining projections`
    : `Through week ${winProbWeek != null ? winProbWeek : currentWeekNum}: weeks already played, plus this week's projection`;
  const useCumulativeChip = focusWeekInView && (leftPrior > 0 || rightPrior > 0 || weekBlocks.length > 1);
  const leftCumulativeVal = useCumulativeChip
    ? projectedMatchupCumulative({
      priorActual: leftPrior,
      focusWeekProj: leftWeekVal,
      remainingProj: leftRemaining == null ? 0 : leftRemaining,
    })
    : null;
  const rightCumulativeVal = useCumulativeChip
    ? projectedMatchupCumulative({
      priorActual: rightPrior,
      focusWeekProj: rightWeekVal,
      remainingProj: rightRemaining == null ? 0 : rightRemaining,
    })
    : null;
  const leftHeaderChip = useCumulativeChip
    ? makeProjChip(team1Id, leftRemaining == null && remainingWinProbWeeks.length > 0 ? null : leftCumulativeVal, { tipTitle: cumulativeTip })
    : makeProjChip(team1Id, weekProjValue(team1Id));
  const rightHeaderChip = useCumulativeChip
    ? makeProjChip(team2Id, rightRemaining == null && remainingWinProbWeeks.length > 0 ? null : rightCumulativeVal, { dotAfter: true, tipTitle: cumulativeTip })
    : makeProjChip(team2Id, weekProjValue(team2Id), { dotAfter: true });
  const leftWeekProjChip = makeProjChip(team1Id, leftWeekVal);
  const rightWeekProjChip = makeProjChip(team2Id, rightWeekVal);
  const remainingWeekProjChip = (week, rosterId, { dotAfter = false } = {}) => {
    if (!remainingWinProbWeeks.some((w) => Number(w) === Number(week))) return null;
    return makeProjChip(
      rosterId,
      rosterWeekProj(remainingHproj.byWeek, week, rosterId),
      { dotAfter, week, variant: 'hproj' },
    );
  };

  const leftMeta = resolveTeamMeta(teamData, team1Id);
  const rightMeta = resolveTeamMeta(teamData, team2Id);
  const leftIsPlaceholder = !!leftMeta.isPlaceholder;
  const rightIsPlaceholder = !!rightMeta.isPlaceholder;

  const hasAnyBreakdown = weekBlocks.some(
    (block) => block.breakdown1 || block.breakdown2
  ) || leftIsPlaceholder || rightIsPlaceholder;

  if (!hasAnyBreakdown && !leftIsPlaceholder && !rightIsPlaceholder) {
    return (
      <div className="yoffs-matchup-view-error">
        No starter data available for this matchup.
      </div>
    );
  }

  let headerLeftTotal = leftIsPlaceholder ? '-' : '—';
  let headerRightTotal = rightIsPlaceholder ? '-' : '—';

  // Add buffer to totals for championship
  const hasBuffer =
    effectiveWeeks.length === 1 &&
    (
      (typeof playoffBufferAmount === 'number' && playoffBufferAmount > 0 &&
        (playoffBufferSide === 'left' || playoffBufferSide === 'right')) ||
      bufferLeftText != null ||
      bufferRightText != null
    );

  if (weekBlocks.length === 1) {
    let leftVal = weekBlocks[0].leftTotalValue != null ? weekBlocks[0].leftTotalValue : 0;
    let rightVal = weekBlocks[0].rightTotalValue != null ? weekBlocks[0].rightTotalValue : 0;
    
    if (hasBuffer) {
      if (playoffBufferSide === 'left') {
        leftVal += playoffBufferAmount;
      } else if (playoffBufferSide === 'right') {
        rightVal += playoffBufferAmount;
      }
    }
    
    headerLeftTotal = weekBlocks[0].leftTotalValue != null ? leftVal.toFixed(1) : '—';
    headerRightTotal = weekBlocks[0].rightTotalValue != null ? rightVal.toFixed(1) : '—';
  } else {
    const leftSum = weekBlocks.reduce((acc, block) => {
      if (block.leftTotalValue != null) {
        return acc + block.leftTotalValue;
      }
      return acc;
    }, 0);
    const rightSum = weekBlocks.reduce((acc, block) => {
      if (block.rightTotalValue != null) {
        return acc + block.rightTotalValue;
      }
      return acc;
    }, 0);

    const hasLeft = weekBlocks.some(
      (block) => block.leftTotalValue != null
    );
    const hasRight = weekBlocks.some(
      (block) => block.rightTotalValue != null
    );

    headerLeftTotal = hasLeft ? leftSum.toFixed(1) : headerLeftTotal;
    headerRightTotal = hasRight ? rightSum.toFixed(1) : headerRightTotal;
  }

  // Season view passes prior weeks as numbers. Add the live week total from
  // this view's polled scores so the cumulative header moves without a refresh.
  if (
    headerLeftOverride == null &&
    headerPriorLeft != null &&
    weekBlocks.length === 1 &&
    weekBlocks[0].leftTotalValue != null
  ) {
    headerLeftTotal = ((Number(headerPriorLeft) || 0) + weekBlocks[0].leftTotalValue).toFixed(1);
  }
  if (
    headerRightOverride == null &&
    headerPriorRight != null &&
    weekBlocks.length === 1 &&
    weekBlocks[0].rightTotalValue != null
  ) {
    headerRightTotal = ((Number(headerPriorRight) || 0) + weekBlocks[0].rightTotalValue).toFixed(1);
  }

  if (headerLeftOverride != null) {
    headerLeftTotal = headerLeftOverride;
  }
  if (headerRightOverride != null) {
    headerRightTotal = headerRightOverride;
  }

  const completedWeeks = getCompletedWeeksCount(season);
  const lastWeekNumber =
    effectiveWeeks.length > 0 ? effectiveWeeks[effectiveWeeks.length - 1] : null;
  const allWeeksCompleted =
    lastWeekNumber != null &&
    (!isCurrentSeason || Number(lastWeekNumber) <= Number(completedWeeks));

  let leftIsWinner = false;
  let rightIsWinner = false;
  let leftIsLoser = false;
  let rightIsLoser = false;

  const seasonCompleteFor17 =
    !isCurrentSeason || Number(completedWeeks) >= 17;

  let enableHighlight = false;

  if (highlightMode === 'weekly') {
    // Highlight any completed week, regardless of overall season completion
    enableHighlight = !!allWeeksCompleted;
  } else if (highlightMode === 'seasonFinalOnly') {
    const threshold = highlightThreshold != null
      ? Number(highlightThreshold)
      : (lastWeekNumber || 0);
    const seasonDoneForView = !isCurrentSeason || Number(completedWeeks) >= threshold;
    const viewingFinalWeek = lastWeekNumber != null && Number(lastWeekNumber) === threshold;
    enableHighlight = !!allWeeksCompleted && seasonDoneForView && viewingFinalWeek;
  } else {
    // Default: highlight only when full 17-week season is complete
    const seasonComplete = seasonCompleteFor17;
    enableHighlight = !!allWeeksCompleted && seasonComplete;
  }

  if (enableHighlight) {
    const leftVal = parseFloat(headerLeftTotal);
    const rightVal = parseFloat(headerRightTotal);
    if (Number.isFinite(leftVal) && Number.isFinite(rightVal)) {
      if (leftVal > rightVal) {
        leftIsWinner = true;
        rightIsLoser = true;
      } else if (rightVal > leftVal) {
        rightIsWinner = true;
        leftIsLoser = true;
      } else if (
        effectiveWeeks.length > 1 &&
        seed1 != null &&
        seed2 != null &&
        seed1 !== seed2
      ) {
        if (Number(seed1) < Number(seed2)) {
          leftIsWinner = true;
          rightIsLoser = true;
        } else {
          rightIsWinner = true;
          leftIsLoser = true;
        }
      }
    }
  }

  const leftTeamBlockClasses = ['yoffs-matchup-team-block', 'yoffs-matchup-team-block--left'];
  const rightTeamBlockClasses = [
    'yoffs-matchup-team-block',
    'yoffs-matchup-team-block--right'
  ];
  if (leftIsWinner) {
    leftTeamBlockClasses.push('yoffs-matchup-team-block--winner');
  } else if (leftIsLoser) {
    leftTeamBlockClasses.push('yoffs-matchup-team-block--loser');
  }
  if (rightIsWinner) {
    rightTeamBlockClasses.push('yoffs-matchup-team-block--winner');
  } else if (rightIsLoser) {
    rightTeamBlockClasses.push('yoffs-matchup-team-block--loser');
  }
  if (isMyRoster(team1Id, myRosterId)) {
    leftTeamBlockClasses.push('yoffs-matchup-team-block--me');
  }
  if (isMyRoster(team2Id, myRosterId)) {
    rightTeamBlockClasses.push('yoffs-matchup-team-block--me');
  }

  const positions = STARTER_POSITION_NAMES || [];

  return (
    <div className="yoffs-matchup-view">
      <div className="yoffs-matchup-header-row">
        <div className="yoffs-matchup-side yoffs-matchup-side--left">
          {leftIsPlaceholder ? (
            <div className="yoffs-matchup-team-block yoffs-matchup-team-block--placeholder">
              <div className="yoffs-matchup-team-placeholder">
                <span className="yoffs-matchup-team-placeholder-text">?????</span>
              </div>
            </div>
          ) : (
            <div className={leftTeamBlockClasses.join(' ')}>
              <div className="yoffs-matchup-team-top">
                {leftMeta.avatarUrl && (
                  <img
                    className="yoffs-matchup-avatar-large"
                    src={leftMeta.avatarUrl}
                    alt={`${leftMeta.teamName} avatar`}
                  />
                )}
                <span className="yoffs-matchup-team-score">
                  {headerLeftTotal}
                </span>
              </div>
              <div className="yoffs-matchup-team-bottom">
                <div className="yoffs-matchup-team-id">
                  {displaySeeds && seed1 != null && (
                    <span className="yoffs-bracket-seed">#{seed1}</span>
                  )}
                  <span className="yoffs-bracket-name">
                    {leftMeta.teamName}
                    {isMyRoster(team1Id, myRosterId) ? <span className="me-chip">YOU</span> : null}
                  </span>
                </div>
                {leftHeaderChip}
              </div>
            </div>
          )}
        </div>
        <div className="yoffs-matchup-side yoffs-matchup-side--right">
          {rightIsPlaceholder ? (
            <div className="yoffs-matchup-team-block yoffs-matchup-team-block--placeholder">
              <div className="yoffs-matchup-team-placeholder">
                <span className="yoffs-matchup-team-placeholder-text">?????</span>
              </div>
            </div>
          ) : (
            <div className={rightTeamBlockClasses.join(' ')}>
              <div className="yoffs-matchup-team-top">
                {rightMeta.avatarUrl && (
                  <img
                    className="yoffs-matchup-avatar-large"
                    src={rightMeta.avatarUrl}
                    alt={`${rightMeta.teamName} avatar`}
                  />
                )}
                <span className="yoffs-matchup-team-score">
                  {headerRightTotal}
                </span>
              </div>
              <div className="yoffs-matchup-team-bottom yoffs-matchup-team-bottom--right">
                {rightHeaderChip}
                <div className="yoffs-matchup-team-id">
                  <span className="yoffs-bracket-name">
                    {rightMeta.teamName}
                    {isMyRoster(team2Id, myRosterId) ? <span className="me-chip">YOU</span> : null}
                  </span>
                  {displaySeeds && seed2 != null && (
                    <span className="yoffs-bracket-seed">#{seed2}</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      {hprojEnabled && !leftIsPlaceholder && !rightIsPlaceholder ? (
        <MatchupWinProbLine
          loading={showProjLoading}
          leftPct={matchupWinProb && matchupWinProb.leftPct}
          rightPct={matchupWinProb && matchupWinProb.rightPct}
          live={matchupWinLive}
          scope={activeWinProbScope}
          onScopeChange={activeWinProbScopeChange}
          weekPhrase={winProbIsCurrentWeek || winProbWeek == null ? 'this week' : `week ${winProbWeek}`}
          weekToggleLabel={winProbIsCurrentWeek || winProbWeek == null ? 'This week' : `Week ${winProbWeek}`}
          seasonPhrase={
            remainingWinProbWeeks.length > 0 && matchupWindowStart != null
              ? `weeks ${matchupWindowStart}–${Math.max(...effectiveWeeks.map(Number).filter((w) => Number.isFinite(w)))}`
              : null
          }
        />
      ) : null}
      {hasBuffer && bufferPlacement !== 'after' && (
        <MatchupWeekView
          key="playoff-buffer"
          positions={[]}
          starters1={[]}
          starters2={[]}
          bench1={[]}
          bench2={[]}
          renderPlayerSide={() => null}
          expanded={false}
          onToggleExpanded={null}
          week={null}
          leftTotalText={
            bufferLeftText != null
              ? bufferLeftText
              : (playoffBufferSide === 'left'
                ? `+${playoffBufferAmount.toFixed(1)}`
                : '-')
          }
          rightTotalText={
            bufferRightText != null
              ? bufferRightText
              : (playoffBufferSide === 'right'
                ? `+${playoffBufferAmount.toFixed(1)}`
                : '-')
          }
          labelOverride={bufferLabel != null ? bufferLabel : 'Semis Buffer'}
          isBufferRow
          bufferSide={playoffBufferSide}
        />
      )}
      {weekBlocks.map((block) => (
        <MatchupWeekView
          key={block.weekNumber}
          positions={positions}
          starters1={block.starters1}
          starters2={block.starters2}
          bench1={block.bench1}
          bench2={block.bench2}
          renderPlayerSide={block.renderPlayerSide}
          week={block.weekNumber}
          leftTotalText={block.leftTotalText}
          rightTotalText={block.rightTotalText}
          leftProj={
            winProbWeek != null && Number(block.weekNumber) === Number(winProbWeek)
              ? leftWeekProjChip
              : remainingWeekProjChip(block.weekNumber, team1Id)
          }
          rightProj={
            winProbWeek != null && Number(block.weekNumber) === Number(winProbWeek)
              ? rightWeekProjChip
              : remainingWeekProjChip(block.weekNumber, team2Id, { dotAfter: true })
          }
          isCurrentWeek={block.isCurrentWeekBlock}
          leftYetToPlayLabel={block.leftYetToPlayLabel}
          leftLiveLabel={block.leftLiveLabel}
          rightYetToPlayLabel={block.rightYetToPlayLabel}
          rightLiveLabel={block.rightLiveLabel}
          expanded={
            Object.prototype.hasOwnProperty.call(
              gridExpandedByWeek,
              block.weekNumber
            )
              ? gridExpandedByWeek[block.weekNumber]
              : false
          }
          onToggleExpanded={
            isSingleWeekWithNoWeeksProp
              ? null
              : () =>
                  setGridExpandedByWeek((prev) => {
                    const currentValue = Object.prototype.hasOwnProperty.call(
                      prev,
                      block.weekNumber
                    )
                      ? prev[block.weekNumber]
                      : true;
                    return {
                      ...prev,
                      [block.weekNumber]: !currentValue
                    };
                  })
          }
        />
      ))}
      {hasBuffer && bufferPlacement === 'after' && (
        <MatchupWeekView
          key="playoff-buffer-after"
          positions={[]}
          starters1={[]}
          starters2={[]}
          bench1={[]}
          bench2={[]}
          renderPlayerSide={() => null}
          expanded={false}
          onToggleExpanded={null}
          week={null}
          leftTotalText={
            bufferLeftText != null
              ? bufferLeftText
              : (playoffBufferSide === 'left'
                ? `+${playoffBufferAmount.toFixed(1)}`
                : '-')
          }
          rightTotalText={
            bufferRightText != null
              ? bufferRightText
              : (playoffBufferSide === 'right'
                ? `+${playoffBufferAmount.toFixed(1)}`
                : '-')
          }
          labelOverride={bufferLabel != null ? bufferLabel : 'Semis Buffer'}
          isBufferRow
          bufferSide={playoffBufferSide}
        />
      )}
      {selectedPlayer && createPortal(
        <div className="player-modal-overlay" onClick={() => setSelectedPlayer(null)}>
          <div className="player-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <PlayerWeeklyScores
              player={selectedPlayer}
              onClose={() => setSelectedPlayer(null)}
              rosters={teamData && teamData.rosters ? teamData.rosters : null}
              users={teamData && teamData.users ? teamData.users : null}
            />
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

export default MatchupView;


