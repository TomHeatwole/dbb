import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import HomeCard from './HomeCard';
import LoadingState from '../LoadingState';
import HprojHint from '../scores/HprojHint';
import useLeagueHproj from '../scores/useLeagueHproj';
import useWeeklyProjectedPoints from '../scores/useWeeklyProjectedPoints';
import { startSitWithProjections } from '../scores/projectionScoring';
import { isFutureSeasonWeek } from '../scores/scoresLineupMode';
import { getPlayerSeasonTotalsMap, getWeekScoreBreakdown } from '../scores/ScoresParser';
import { fetchNflScoreboard } from '../lookups/GamesLookup';
import { fetchInjuriesForWeek } from '../lookups/InjuryLookup';
import { fetchPlayersData, fetchPlayerIdMap } from '../lookups/PlayerLookup';
import { fetchScoresData } from '../lookups/ScoresLookup';
import { buildRosterIdToTeamInfoMap, fetchTeamData } from '../lookups/TeamLookup';
import { applyLiveEspnOverlay, ensureEspnWeekBox } from '../lookups/EspnBoxScoreLookup';
import { mergeEspnStatLinesIntoLabels } from '../scores/overlayEspnLiveScores';
import { mapPlayersToGames, getGameDisplayForTeam, isScoreboardWeekComplete } from '../scores/GamesParser';
import { hprojPageHref, ownerFirstNameCounts } from '../scores/hprojTeamSim';
import { CURRENT_YEAR, getCurrentNFLWeek } from '../utils/DateHelper';
import { readPlayersSnapshot } from '../utils/database';
import { HPROJ_ON_SCORES } from '../utils/featureToggles';
import { useMyRosterId, isMyRoster } from '../hooks/useAuthUser';
import { rosterWeekActivity } from '../scores/rosterWeekActivity';
import { createLiveScoresPoller } from '../utils/livePolling';
import { PLAYOFF_HOME_CARD_CLASS } from './homePlayoffCards';
import { loadCumulativePlayoffHome } from './playoffHomeField';

const SCOREBOARD_ICON = '/data/scoreboard.svg';

function fmt(n) {
  return Number(n || 0).toFixed(1);
}

function ThisWeeksProjectionsCard({ currentWeekOverride = null, playoffFieldOnly = false }) {
  const season = CURRENT_YEAR;
  const week = useMemo(() => {
    const raw = currentWeekOverride != null ? Number(currentWeekOverride) : getCurrentNFLWeek(season);
    if (!Number.isFinite(raw) || raw < 1) return 1;
    return Math.min(17, raw);
  }, [currentWeekOverride, season]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [weeksParsedData, setWeeksParsedData] = useState(null);
  const [rosters, setRosters] = useState(null);
  const [users, setUsers] = useState(null);
  const [playersData, setPlayersData] = useState(null);
  const [playerIdMap, setPlayerIdMap] = useState(null);
  const [playerGameLabels, setPlayerGameLabels] = useState({});
  const [espnStatLines, setEspnStatLines] = useState({});
  const [playersTeamMap, setPlayersTeamMap] = useState({});
  const [injuriesMap, setInjuriesMap] = useState({});
  const [isWeekCompleteByGames, setIsWeekCompleteByGames] = useState(false);
  const [rankMode, setRankMode] = useState('scores');
  const [playoffFieldIds, setPlayoffFieldIds] = useState(playoffFieldOnly ? null : []);
  const overlayCtxRef = useRef({});

  const myRosterId = useMyRosterId(rosters, users);
  const projectedPtsById = useWeeklyProjectedPoints(season, week);
  const labelsWithEspn = useMemo(
    () => mergeEspnStatLinesIntoLabels(playerGameLabels, espnStatLines),
    [playerGameLabels, espnStatLines],
  );
  const weekEntries = useMemo(() => {
    const fromScores = Array.isArray(weeksParsedData) ? weeksParsedData[week - 1] : null;
    if (Array.isArray(fromScores) && fromScores.length) return fromScores;
    return (rosters || [])
      .filter((r) => r && r.roster_id != null)
      .map((r) => ({
        roster_id: r.roster_id,
        players: r.players || [],
        starters: r.starters || [],
        players_points: {},
        starters_points: [],
      }));
  }, [weeksParsedData, week, rosters]);
  const weekScoresByRoster = useMemo(() => {
    if (!weekEntries.length) return null;
    const padded = Array.from({ length: week }, () => []);
    padded[week - 1] = weekEntries;
    return getWeekScoreBreakdown(padded, week, rosters);
  }, [weekEntries, week, rosters]);
  const playerSeasonTotalsMap = useMemo(
    () => getPlayerSeasonTotalsMap(weeksParsedData),
    [weeksParsedData],
  );
  const { hprojByRoster, liveProjByRoster, gamesStarted } = useLeagueHproj({
    season,
    week,
    rosters,
    playersData,
    projectedPtsById,
    playerGameLabels: labelsWithEspn,
    weekScoresByRoster,
    injuriesMap,
    playerIdMap,
    enabled: HPROJ_ON_SCORES,
    priorityRosterIds: playoffFieldOnly ? playoffFieldIds : null,
  });
  const firstNameCounts = useMemo(
    () => ownerFirstNameCounts(rosters, users),
    [rosters, users],
  );
  const rosterMap = useMemo(
    () => buildRosterIdToTeamInfoMap(rosters, users),
    [rosters, users],
  );

  const liveMode = Boolean(gamesStarted && !isWeekCompleteByGames);

  useEffect(() => {
    if (!playoffFieldOnly) {
      setPlayoffFieldIds([]);
      return undefined;
    }
    let cancelled = false;
    setPlayoffFieldIds(null);
    loadCumulativePlayoffHome(season, week)
      .then((data) => {
        if (cancelled) return;
        const ids = (data && Array.isArray(data.field) ? data.field : [])
          .map((row) => Number(row && row.rosterId))
          .filter((id) => Number.isFinite(id));
        setPlayoffFieldIds(ids);
      })
      .catch(() => {
        if (!cancelled) setPlayoffFieldIds([]);
      });
    return () => { cancelled = true; };
  }, [playoffFieldOnly, season, week]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [weeksData, teamData, idMap] = await Promise.all([
          fetchScoresData(season),
          fetchTeamData(season),
          fetchPlayerIdMap(),
        ]);
        if (cancelled) return;
        const players = await fetchPlayersData(
          teamData && teamData.rosters ? teamData.rosters : null,
        );
        if (cancelled) return;
        let weeks = weeksData;
        try {
          const scoreboard = await fetchNflScoreboard(Number(season), week);
          const overlaid = await applyLiveEspnOverlay({
            weeks: weeksData,
            week,
            season,
            scoreboard,
            playerIdMap: idMap,
            playersData: players,
          });
          if (overlaid && Array.isArray(overlaid.weeks)) weeks = overlaid.weeks;
          if (!cancelled && overlaid && overlaid.statLines && Object.keys(overlaid.statLines).length) {
            setEspnStatLines(overlaid.statLines);
          }
        } catch (_) {
          // keep Sleeper weeks if ESPN overlay fails
        }
        if (cancelled) return;
        setWeeksParsedData(weeks);
        setRosters(teamData && teamData.rosters ? teamData.rosters : null);
        setUsers(teamData && teamData.users ? teamData.users : null);
        setPlayersData(players);
        setPlayerIdMap(idMap);
      } catch (_) {
        if (!cancelled) {
          setError('Unable to load this week\'s board right now.');
          setWeeksParsedData(null);
          setRosters(null);
          setUsers(null);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [season, week]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const m = await fetchInjuriesForWeek(season, week);
        if (!cancelled) setInjuriesMap(m || {});
      } catch (_) {
        if (!cancelled) setInjuriesMap({});
      }
    })();
    return () => { cancelled = true; };
  }, [season, week]);

  useEffect(() => {
    setEspnStatLines({});
  }, [season, week]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!week || Number(week) < 1) {
          if (!cancelled) setPlayersTeamMap({});
          return;
        }
        const snap = await readPlayersSnapshot(String(season), Number(week));
        const data = snap && snap.snapshot && snap.snapshot.data ? snap.snapshot.data : null;
        if (cancelled) return;
        if (!data) {
          setPlayersTeamMap({});
          return;
        }
        const next = {};
        for (const [pid, pinfo] of Object.entries(data)) {
          const abbr = pinfo && (pinfo.team || pinfo.team_abbr || pinfo.team_abbreviation);
          if (abbr) next[String(pid)] = String(abbr);
        }
        setPlayersTeamMap(next);
      } catch (_) {
        if (!cancelled) setPlayersTeamMap({});
      }
    })();
    return () => { cancelled = true; };
  }, [season, week]);

  overlayCtxRef.current = { playerIdMap, playersData };

  useEffect(() => {
    if (!playerIdMap || !playersData || !week) return undefined;
    if (String(season) !== String(CURRENT_YEAR) || Number(week) !== Number(getCurrentNFLWeek())) {
      return undefined;
    }
    let cancelled = false;
    const poller = createLiveScoresPoller({
      season,
      week,
      forceOnStartAndFocus: true,
      getOverlayContext: () => overlayCtxRef.current,
      onData: ({ newWeeks, espnStatLines: nextLines }) => {
        if (cancelled || !Array.isArray(newWeeks)) return;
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
  }, [season, week, playerIdMap, playersData]);

  useEffect(() => {
    if (!playersData || !playerIdMap || !weeksParsedData) return undefined;
    if (!weekEntries.length) {
      setPlayerGameLabels({});
      setIsWeekCompleteByGames(false);
      return undefined;
    }
    const playerIdSet = new Set();
    for (const entry of weekEntries) {
      let playersArray = entry && entry.players;
      if ((!playersArray || !playersArray.length) && Array.isArray(rosters)) {
        const roster = rosters.find((r) => r && Number(r.roster_id) === Number(entry && entry.roster_id));
        if (roster && Array.isArray(roster.players)) playersArray = roster.players;
      }
      if (Array.isArray(playersArray)) {
        for (const pid of playersArray) playerIdSet.add(pid);
      }
    }
    const playerIds = Array.from(playerIdSet);
    if (!playerIds.length) {
      setPlayerGameLabels({});
      setIsWeekCompleteByGames(false);
      return undefined;
    }
    let cancelled = false;
    fetchNflScoreboard(Number(season), week)
      .then(async (json) => {
        if (cancelled) return;
        try {
          setIsWeekCompleteByGames(isScoreboardWeekComplete(json));
        } catch (_) {
          setIsWeekCompleteByGames(false);
        }
        const boxPromise = ensureEspnWeekBox({
          season,
          week,
          scoreboard: json,
          playerIdMap,
          playersData,
        }).catch(() => null);
        const mapping = await mapPlayersToGames(
          playerIds,
          playersData,
          playerIdMap,
          json,
          playersTeamMap,
        );
        const labels = {};
        for (const pid of playerIds) {
          const item = mapping[pid];
          const ev = item && item.event;
          const teamForWeek = item && item.team;
          const d = ev ? getGameDisplayForTeam(ev, teamForWeek) : { text: 'BYE', live: false };
          const eventId = ev && ev.id ? String(ev.id) : null;
          labels[pid] = { ...d, team: teamForWeek || null, eventId };
        }
        if (!cancelled) setPlayerGameLabels(labels);
        const box = await boxPromise;
        if (!cancelled && box && box.statLines) {
          setEspnStatLines(box.statLines);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPlayerGameLabels({});
          setIsWeekCompleteByGames(false);
        }
      });
    return () => { cancelled = true; };
  }, [season, week, playersData, playerIdMap, weekEntries, rosters, weeksParsedData, playersTeamMap]);

  const fieldIdSet = useMemo(() => {
    if (!playoffFieldOnly) return null;
    if (!Array.isArray(playoffFieldIds)) return null;
    return new Set(playoffFieldIds.map((id) => Number(id)));
  }, [playoffFieldOnly, playoffFieldIds]);

  const rows = useMemo(() => {
    if (!weekScoresByRoster || !weekEntries.length) return [];
    if (playoffFieldOnly && !fieldIdSet) return [];
    const lineupMode = liveMode && rankMode === 'projections' ? 'projections' : 'scores';
    return weekEntries
      .filter((entry) => entry && entry.roster_id != null)
      .filter((entry) => !fieldIdSet || fieldIdSet.has(Number(entry.roster_id)))
      .map((entry) => {
        const rid = entry.roster_id;
        const raw = weekScoresByRoster[rid] || weekScoresByRoster[String(rid)];
        const computed = raw
          ? startSitWithProjections(
            raw,
            playersData,
            playerIdMap,
            labelsWithEspn,
            injuriesMap,
            playerSeasonTotalsMap,
            projectedPtsById,
            lineupMode,
            { futureWeek: isFutureSeasonWeek(season, week) },
          )
          : null;
        const info = rosterMap[Number(rid)] || rosterMap[rid] || {};
        const ownerName = info.ownerName || '';
        const href = HPROJ_ON_SCORES
          ? hprojPageHref(week, { rosterId: rid, ownerName }, firstNameCounts)
          : null;
        return {
          rosterId: rid,
          teamName: info.teamName || `Team ${rid}`,
          avatarUrl: info.user
            ? (info.user.team_avatar_url || info.user.user_avatar_url || info.user.avatar_url || null)
            : null,
          sleeperProj: computed
            ? Number(computed.optimalProjTotal ?? computed.starterProjTotal ?? 0)
            : 0,
          actual: computed ? Number(computed.starterActualTotal ?? 0) : 0,
          hproj: hprojByRoster[String(rid)] ?? null,
          liveProj: liveProjByRoster[String(rid)] ?? null,
          hprojHref: href,
          allGamesFinished: Boolean(
            liveMode && rosterWeekActivity(computed, labelsWithEspn).allGamesFinished
          ),
        };
      });
  }, [
    weekEntries,
    weekScoresByRoster,
    playoffFieldOnly,
    fieldIdSet,
    season,
    week,
    liveMode,
    rankMode,
    playersData,
    playerIdMap,
    labelsWithEspn,
    injuriesMap,
    playerSeasonTotalsMap,
    projectedPtsById,
    rosterMap,
    firstNameCounts,
    hprojByRoster,
    liveProjByRoster,
  ]);

  const ranked = useMemo(() => {
    const copy = rows.slice();
    copy.sort((a, b) => {
      let av;
      let bv;
      if (liveMode) {
        if (rankMode === 'projections') {
          av = Number.isFinite(a.liveProj) ? a.liveProj : (Number.isFinite(a.hproj) ? a.hproj : a.actual);
          bv = Number.isFinite(b.liveProj) ? b.liveProj : (Number.isFinite(b.hproj) ? b.hproj : b.actual);
        } else {
          av = a.actual;
          bv = b.actual;
        }
      } else if (isWeekCompleteByGames) {
        av = a.actual;
        bv = b.actual;
      } else {
        av = Number.isFinite(a.hproj) ? a.hproj : a.sleeperProj;
        bv = Number.isFinite(b.hproj) ? b.hproj : b.sleeperProj;
      }
      if (bv !== av) return bv - av;
      return String(a.rosterId).localeCompare(String(b.rosterId));
    });
    return playoffFieldOnly ? copy : copy.slice(0, 10);
  }, [rows, liveMode, rankMode, isWeekCompleteByGames, playoffFieldOnly]);

  const scoresMode = liveMode || isWeekCompleteByGames;
  const title = (playoffFieldOnly || scoresMode)
    ? `Week ${week} Scores`
    : `Week ${week} Projections`;
  const scoresHref = `/Scores/Week?week=${week}`;

  const boardLoading = loading || (playoffFieldOnly && playoffFieldIds == null);
  const minRows = playoffFieldOnly ? 4 : 1;

  let body = null;
  if (boardLoading) {
    body = (
      <LoadingState
        className="this-week-proj-loading"
        label={`Loading Week ${week}…`}
        ariaLabel={`Loading Week ${week} projections`}
      />
    );
  } else if (error) {
    body = <div className="week-stars-status week-stars-status--error">{error}</div>;
  } else if (ranked.length < minRows) {
    body = (
      <div className="week-stars-status">
        Not enough data yet for Week {week}.
      </div>
    );
  } else {
    body = (
      <div className="this-week-proj-body">
        {liveMode ? (
          <div className="this-week-proj-sort">
            <span className="this-week-proj-sort-label">Sort by:</span>
            <div className="this-week-proj-toggle" role="group" aria-label="Sort by">
              <button
                type="button"
                className={`this-week-proj-toggle-btn${rankMode === 'scores' ? ' is-active' : ''}`}
                aria-pressed={rankMode === 'scores'}
                onClick={() => setRankMode('scores')}
              >
                Score
              </button>
              <button
                type="button"
                className={`this-week-proj-toggle-btn${rankMode === 'projections' ? ' is-active' : ''}`}
                aria-pressed={rankMode === 'projections'}
                aria-label="Live Proj"
                title="Live Proj"
                onClick={() => setRankMode('projections')}
              >
                LP
              </button>
            </div>
          </div>
        ) : null}
        <div className={`this-week-proj-rows${scoresMode ? '' : ' this-week-proj-rows--proj-only'}`}>
          {ranked.map((row, idx) => {
            const mine = isMyRoster(row.rosterId, myRosterId);
            const chipHref = row.hprojHref;
            const chipValue = liveMode
              ? (Number.isFinite(row.liveProj) ? row.liveProj : row.hproj)
              : row.hproj;
            return (
              <div className={`this-week-proj-row${mine ? ' this-week-proj-row--me' : ''}`} key={row.rosterId}>
                <span className="this-week-proj-rank">#{idx + 1}</span>
                <Link to={`/team/${row.rosterId}?tab=Scores&week=${week}`} className="this-week-proj-team">
                  {row.avatarUrl ? (
                    <img
                      className="this-week-proj-avatar"
                      src={row.avatarUrl}
                      alt=""
                    />
                  ) : (
                    <span className="this-week-proj-avatar this-week-proj-avatar--empty" />
                  )}
                  <span className="this-week-proj-name">
                    {row.teamName}
                    {mine ? <span className="me-chip">YOU</span> : null}
                  </span>
                </Link>
                {scoresMode ? (
                  <span className="this-week-proj-nums">
                    <span className={`this-week-proj-score${row.allGamesFinished ? ' this-week-proj-score--final' : ''}`}>
                      {fmt(row.actual)}
                      <span className="this-week-proj-units"> pts</span>
                    </span>
                    <span className="this-week-proj-proj">
                      {row.allGamesFinished ? (
                        <span className="this-week-proj-all-done">All games finished</span>
                      ) : HPROJ_ON_SCORES && Number.isFinite(chipValue) ? (
                        <HprojHint
                          href={chipHref}
                          value={chipValue}
                          size="sm"
                          variant={liveMode ? 'live' : 'hproj'}
                        />
                      ) : null}
                    </span>
                  </span>
                ) : (
                  <span className="this-week-proj-proj-only">
                    {HPROJ_ON_SCORES && Number.isFinite(chipValue) ? (
                      <HprojHint
                        href={chipHref}
                        value={chipValue}
                        size="sm"
                        variant="hproj"
                      />
                    ) : (
                      <HprojHint
                        value={row.sleeperProj}
                        variant="sleeper"
                        tipTitle="Sleeper sum of totals"
                        showTag={false}
                        className="this-week-proj-sleeper-hint"
                      />
                    )}
                    <span className="this-week-proj-units"> proj</span>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const cardClass = playoffFieldOnly
    ? `playoff-week-scores-card this-week-proj-card ${PLAYOFF_HOME_CARD_CLASS}`
    : 'this-week-proj-card';

  return (
    <HomeCard className={cardClass}>
      <div className="home-card-inner">
        <div className="home-card-title-row">
          <h2 className="home-card-title login-home-card-title">
            {playoffFieldOnly || scoresMode ? (
              <img
                src={SCOREBOARD_ICON}
                alt=""
                className="login-home-card-title-logo"
                aria-hidden="true"
              />
            ) : (
              <span aria-hidden="true">🔮 </span>
            )}
            {title}
          </h2>
          <Link className="active-playoffs-link" to={scoresHref}>
            Scores →
          </Link>
        </div>
        {body}
      </div>
    </HomeCard>
  );
}

export default ThisWeeksProjectionsCard;
