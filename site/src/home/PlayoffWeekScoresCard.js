import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import HomeCard from './HomeCard';
import LoadingState from '../LoadingState';
import { CURRENT_YEAR } from '../utils/DateHelper';
import { useMyCurrentRosterId, isMyRoster } from '../hooks/useAuthUser';
import { PLAYOFF_HOME_CARD_CLASS } from './homePlayoffCards';
import { loadCumulativePlayoffHome } from './playoffHomeField';

const SCOREBOARD_ICON = '/data/scoreboard.svg';

function formatScore(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val.toFixed(1);
  return '—';
}

function PlayoffWeekScoresCard({ currentWeekOverride = null }) {
  const myRosterId = useMyCurrentRosterId();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [board, setBoard] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadCumulativePlayoffHome(CURRENT_YEAR, currentWeekOverride)
      .then((data) => {
        if (cancelled) return;
        setBoard(data);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError('Unable to load this week’s scores right now.');
        setBoard(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentWeekOverride]);

  const week = board && board.week ? board.week : currentWeekOverride;
  const scoresHref = `/Scores/Week?week=${week || ''}`;

  let body = null;
  if (loading) {
    body = (
      <LoadingState
        className="active-playoffs-loading"
        label={`Loading Week ${week || ''}…`}
        ariaLabel="Loading playoff week scores"
      />
    );
  } else if (error) {
    body = <div className="active-playoffs-status active-playoffs-status--error">{error}</div>;
  } else if (!board || !board.weekScores || board.weekScores.length < 4) {
    body = (
      <div className="active-playoffs-status">
        Not enough data yet for Week {week}.
      </div>
    );
  } else {
    body = (
      <div className="playoff-week-scores-list">
        {board.weekScores.map((team, index) => {
          const mine = isMyRoster(team.rosterId, myRosterId);
          return (
            <Link
              key={team.rosterId}
              to={`/team/${team.rosterId}?tab=Scores&week=${board.week}`}
              className={`playoff-standings-row playoff-week-scores-row${mine ? ' playoff-standings-row--me' : ''}`}
            >
              <span className={`playoff-picture-seed playoff-picture-seed--${index + 1}`}>
                #{index + 1}
              </span>
              {team.avatarUrl ? (
                <img className="playoff-picture-avatar" src={team.avatarUrl} alt="" />
              ) : (
                <span className="playoff-picture-avatar playoff-picture-avatar--empty" aria-hidden="true" />
              )}
              <span className="playoff-picture-name">
                {team.teamName}
                {mine ? <span className="me-chip">YOU</span> : null}
              </span>
              <span className="playoff-picture-pts">
                {formatScore(team.weekPoints)}
                <span className="playoff-picture-pts-units"> pts</span>
              </span>
            </Link>
          );
        })}
      </div>
    );
  }

  return (
    <HomeCard className={`playoff-week-scores-card ${PLAYOFF_HOME_CARD_CLASS}`}>
      <div className="home-card-inner">
        <div className="home-card-title-row">
          <h2 className="home-card-title login-home-card-title">
            <img
              src={SCOREBOARD_ICON}
              alt=""
              className="login-home-card-title-logo"
              aria-hidden="true"
            />
            Week {week} Scores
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

export default PlayoffWeekScoresCard;
