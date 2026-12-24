import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import HomeCard from './HomeCard';
import LoadingState from '../LoadingState';
import { CURRENT_YEAR } from '../utils/DateHelper';
import { fetchScoresData } from '../lookups/ScoresLookup';
import { fetchTeamData, fetchTradedPicks, buildRosterIdToTeamInfoMap } from '../lookups/TeamLookup';
import { fetchPlayersData, fetchPlayerIdMap } from '../lookups/PlayerLookup';
import { useMyCurrentRosterId, isMyRoster } from '../hooks/useAuthUser';
import { loadPlayoffHprojField, oddsByRosterFromField } from '../playoffs/playoffHprojFieldLoader';
import { fmtHprojOddsPct } from '../playoffs/playoffHprojOddsUi';
import { bestBallTotalsForRange, bestBallTotalsThrough } from './playoffHomeField';
import {
  buildDraftPreviewRounds,
  buildTradedPickMap,
  mergeTradedPickLists,
  playoffThroughWeek,
  previewPlaceToRosterId,
} from './draftPreview';

function winPctByRosterFromOdds(oddsByRoster) {
  const winPctByRoster = {};
  Object.keys(oddsByRoster || {}).forEach((rid) => {
    const pct = Number(oddsByRoster[rid] && oddsByRoster[rid].winPct);
    if (Number.isFinite(pct)) winPctByRoster[rid] = pct;
  });
  return winPctByRoster;
}

function playoffWeekTotalsFromRange(weeksData, players, idMap, throughWeek) {
  const playoffWeekTotals = {};
  for (let week = 15; week <= 17; week += 1) {
    const weekTotals = week <= throughWeek
      ? bestBallTotalsForRange(weeksData, players, idMap, week, week)
      : {};
    Object.keys(weekTotals).forEach((rid) => {
      const id = Number(rid);
      if (!playoffWeekTotals[id]) playoffWeekTotals[id] = [0, 0, 0];
      playoffWeekTotals[id][week - 15] = weekTotals[rid];
    });
  }
  return playoffWeekTotals;
}

function DraftPreviewCard({ currentWeekOverride = null }) {
  const myRosterId = useMyCurrentRosterId();
  const draftYear = String(Number(CURRENT_YEAR) + 1);
  const season = String(CURRENT_YEAR);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [rounds, setRounds] = useState(null);
  const [selectedRound, setSelectedRound] = useState(1);
  const [playoffsComplete, setPlayoffsComplete] = useState(false);
  const [usedWinPct, setUsedWinPct] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const throughWeek = playoffThroughWeek(currentWeekOverride);
        const needsDraftYearFetch = draftYear !== season;
        const complete = Number(currentWeekOverride) > 17;
        const [weeksData, teamData, tradedPicksSeason, tradedPicksDraftYear, idMap, hprojView] = await Promise.all([
          fetchScoresData(season),
          fetchTeamData(season),
          fetchTradedPicks(season),
          needsDraftYearFetch ? fetchTradedPicks(draftYear).catch(() => []) : Promise.resolve([]),
          fetchPlayerIdMap(),
          complete
            ? Promise.resolve(null)
            : loadPlayoffHprojField(season, { cancelled: () => cancelled }).catch(() => null),
        ]);

        if (cancelled) return;

        if (!weeksData || !Array.isArray(weeksData)) {
          throw new Error('No scores data');
        }
        if (!teamData || !Array.isArray(teamData.rosters) || !Array.isArray(teamData.users)) {
          throw new Error('No team data');
        }
        if (teamData.rosters.length !== 10) {
          throw new Error('Expected exactly 10 teams');
        }

        let players = null;
        try {
          players = await fetchPlayersData(teamData.rosters);
        } catch (_) {
          players = null;
        }
        if (cancelled) return;

        const rosterMap = buildRosterIdToTeamInfoMap(teamData.rosters, teamData.users);
        const regSeasonTotals = bestBallTotalsThrough(weeksData, players, idMap, 14);
        const seasonThroughPlayoffs = bestBallTotalsThrough(weeksData, players, idMap, throughWeek);
        const playoffTotals = {};
        Object.keys(regSeasonTotals).forEach((rid) => {
          playoffTotals[rid] = (Number(seasonThroughPlayoffs[rid]) || 0) - (Number(regSeasonTotals[rid]) || 0);
        });
        const playoffWeekTotals = playoffWeekTotalsFromRange(
          weeksData,
          players,
          idMap,
          throughWeek,
        );
        const oddsByRoster = oddsByRosterFromField(hprojView && hprojView.field);
        const winPctByRoster = complete ? null : winPctByRosterFromOdds(oddsByRoster);
        const placeToRosterId = previewPlaceToRosterId({
          season,
          regSeasonTotals,
          playoffTotals,
          playoffWeekTotals,
          winPctByRoster: complete ? null : winPctByRoster,
        });

        const missing = [];
        for (let place = 1; place <= 10; place += 1) {
          if (placeToRosterId[place] == null) missing.push(place);
        }
        if (missing.length) {
          throw new Error(`Missing placements: ${missing.join(', ')}`);
        }

        const tradedMap = buildTradedPickMap(
          mergeTradedPickLists(tradedPicksSeason, tradedPicksDraftYear),
          draftYear,
        );
        const nextRounds = buildDraftPreviewRounds({
          placeToRosterId,
          tradedMap,
          draftYear,
          rosterMap,
          playoffsComplete: complete,
          winPctByRoster: complete ? null : winPctByRoster,
        });
        const rankedByWinPct = nextRounds.some((round) => (
          round.picks.some((pick) => pick.projected && pick.winPct != null)
        ));

        if (!cancelled) {
          setPlayoffsComplete(complete);
          setUsedWinPct(rankedByWinPct);
          setRounds(nextRounds);
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setError(e && e.message ? e.message : 'Unable to load the draft preview right now.');
          setRounds(null);
          setLoading(false);
        }
      }
    }

    load();
    return () => {
      cancelled = true;
    };
  }, [currentWeekOverride, draftYear, season]);

  const title = `👨🏿‍🎓 ${draftYear} Draft Preview`;
  const caption = playoffsComplete
    ? `Picks follow ${season} finish in reverse order. Traded picks show the team they came from.`
    : usedWinPct
      ? `Picks 01–06 follow ${season} regular-season finish. Picks 07–10 are projected from Hwang Proj title odds, using win % as finish place, and can still change.`
      : `Picks 01–06 follow ${season} regular-season finish. Picks 07–10 are projected from current playoff standings and can still change.`;

  const activeRound = useMemo(() => {
    if (!rounds || !rounds.length) return null;
    return rounds.find((row) => row.round === selectedRound) || rounds[0];
  }, [rounds, selectedRound]);

  let body = null;
  if (loading) {
    body = <LoadingState label="Loading draft preview…" ariaLabel="Loading draft preview" />;
  } else if (error) {
    body = <div className="rookie-draft-status rookie-draft-status--error">{error}</div>;
  } else if (!activeRound) {
    body = <div className="rookie-draft-status">No draft preview data found.</div>;
  } else {
    body = (
      <div className="draft-recap-container draft-preview-container">
        <p className="draft-preview-caption">{caption}</p>
        <select
          className="draft-recap-round-select"
          value={selectedRound}
          onChange={(e) => setSelectedRound(Number(e.target.value))}
          aria-label="Select round"
        >
          {rounds.map(({ round }) => (
            <option key={round} value={round}>Round {round}</option>
          ))}
        </select>
        <div className="draft-preview-cols" aria-hidden="true">
          <span />
          <span>Picking</span>
          <span />
          <span>{season} finish</span>
        </div>
        <div className="draft-recap-pick-list" role="list" aria-label={`${draftYear} round ${activeRound.round} picks`}>
          {activeRound.picks.map((pick) => {
            const ownerMine = isMyRoster(pick.ownerRosterId, myRosterId);
            const originalMine = isMyRoster(pick.originalRosterId, myRosterId);
            return (
              <React.Fragment key={pick.pickLabel}>
                {pick.projected && pick.pickNum === 7 ? (
                  <div className="draft-preview-split" role="presentation">
                    {usedWinPct ? 'Projected from Hwang Proj title odds' : 'Projected from playoff standings'}
                  </div>
                ) : null}
                <div
                  role="listitem"
                  className={[
                    'draft-recap-pick',
                    'draft-preview-pick',
                    pick.projected ? 'draft-preview-pick--projected' : 'draft-preview-pick--locked',
                    pick.isTraded ? 'draft-preview-pick--traded' : '',
                  ].filter(Boolean).join(' ')}
                >
                  <span className="draft-recap-pick-num">{pick.pickLabel}</span>
                  <Link
                    className={`draft-preview-team${ownerMine ? ' rookie-draft-row--me' : ''}`}
                    to={`/team/${pick.ownerRosterId}`}
                  >
                    <span className="draft-recap-team-avatar-wrap">
                      {pick.ownerAvatarUrl ? (
                        <img className="draft-recap-team-avatar" src={pick.ownerAvatarUrl} alt="" />
                      ) : (
                        <div className="draft-recap-team-avatar draft-recap-team-avatar--placeholder" />
                      )}
                    </span>
                    <span className="draft-preview-team-text">
                      <span className="draft-preview-team-name">
                        <span className="draft-preview-name-text">{pick.ownerTeamName}</span>
                        {ownerMine ? <span className="me-chip">YOU</span> : null}
                      </span>
                      {pick.projected ? (
                        <span className="draft-preview-projected-chip">projected</span>
                      ) : null}
                    </span>
                  </Link>
                  <span className="draft-preview-traded-slot">
                    {pick.isTraded ? (
                      <span
                        className="draft-preview-traded-icon"
                        title={`Traded from ${pick.originalTeamName}`}
                        aria-label={`Traded from ${pick.originalTeamName}`}
                      >
                        ↔
                      </span>
                    ) : null}
                  </span>
                  <Link
                    className={`draft-preview-origin${originalMine ? ' rookie-draft-row--me' : ''}`}
                    to={`/team/${pick.originalRosterId}`}
                    aria-label={
                      pick.isTraded
                        ? `${pick.pickLabel} from ${pick.originalTeamName}, ${season} finish #${pick.place}`
                        : `${pick.originalTeamName}, ${season} finish #${pick.place}`
                    }
                  >
                    <span className="draft-preview-origin-text">
                      <span className="draft-preview-origin-name">
                        {originalMine ? <span className="me-chip">YOU</span> : null}
                        <span className="draft-preview-name-text">{pick.originalTeamName}</span>
                      </span>
                      <span className="draft-preview-place">
                        #{pick.place}
                        {pick.projected && pick.winPct != null ? (
                          <span className="draft-preview-win-pct">
                            {' · '}
                            {fmtHprojOddsPct(pick.winPct)}
                          </span>
                        ) : null}
                      </span>
                    </span>
                    <span className="draft-recap-team-avatar-wrap">
                      {pick.originalAvatarUrl ? (
                        <img className="draft-recap-team-avatar" src={pick.originalAvatarUrl} alt="" />
                      ) : (
                        <div className="draft-recap-team-avatar draft-recap-team-avatar--placeholder" />
                      )}
                    </span>
                  </Link>
                </div>
              </React.Fragment>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <HomeCard>
      <div className="home-card-inner">
        <h2 className="home-card-title">{title}</h2>
        <div className="home-card-body">{body}</div>
      </div>
    </HomeCard>
  );
}

export default DraftPreviewCard;
