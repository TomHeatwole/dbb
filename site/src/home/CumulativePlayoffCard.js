import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import HomeCard from './HomeCard';
import LoadingState from '../LoadingState';
import { CURRENT_YEAR } from '../utils/DateHelper';
import { useMyCurrentRosterId, isMyRoster } from '../hooks/useAuthUser';
import { loadPlayoffHprojField, oddsByRosterFromField } from '../playoffs/playoffHprojFieldLoader';
import { HprojOddsPctLink } from '../playoffs/playoffHprojOddsUi';
import { PLAYOFF_HOME_CARD_CLASS } from './homePlayoffCards';
import { loadCumulativePlayoffHome } from './playoffHomeField';

function formatScore(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val.toFixed(1);
  return '—';
}

function CumulativePlayoffCard({ currentWeekOverride = null }) {
  const myRosterId = useMyCurrentRosterId();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [picture, setPicture] = useState(null);
  const [oddsByRoster, setOddsByRoster] = useState(null);
  const [oddsState, setOddsState] = useState('loading');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadCumulativePlayoffHome(CURRENT_YEAR, currentWeekOverride)
      .then((data) => {
        if (cancelled) return;
        setPicture(data);
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError('Unable to load playoff standings right now.');
        setPicture(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentWeekOverride]);

  useEffect(() => {
    let cancelled = false;
    setOddsState('loading');
    loadPlayoffHprojField(CURRENT_YEAR, { cancelled: () => cancelled })
      .then((view) => {
        if (cancelled) return;
        setOddsByRoster(oddsByRosterFromField(view && view.field));
        setOddsState(view && view.field ? 'ready' : 'error');
      })
      .catch(() => {
        if (!cancelled) setOddsState('error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const weeksLabel = picture && picture.weeksCount === 1
    ? '1 week'
    : `${picture ? picture.weeksCount : 0} weeks`;

  let body = null;
  if (loading) {
    body = (
      <LoadingState
        className="active-playoffs-loading"
        label="Loading playoffs…"
        ariaLabel="Loading playoffs"
      />
    );
  } else if (error) {
    body = <div className="active-playoffs-status active-playoffs-status--error">{error}</div>;
  } else if (!picture || !picture.field || picture.field.length < 4) {
    body = (
      <div className="active-playoffs-status">
        Not enough data yet to show the playoffs.
      </div>
    );
  } else {
    body = (
      <div className="playoff-standings-body">
        <p className="playoff-picture-caption">
          Top 4 by season points · through {weeksLabel}
        </p>
        <div className="playoff-standings-cols" aria-hidden="true">
          <span />
          <span>Pts</span>
          <span>Win</span>
        </div>
        <div className="playoff-standings-list">
          {picture.field.map((team) => {
            const mine = isMyRoster(team.rosterId, myRosterId);
            const odds = oddsByRoster ? oddsByRoster[Number(team.rosterId)] : null;
            return (
              <div
                key={team.rosterId}
                className={`playoff-standings-row${mine ? ' playoff-standings-row--me' : ''}`}
              >
                <Link to={`/team/${team.rosterId}`} className="playoff-standings-team">
                  <span className={`playoff-picture-seed playoff-picture-seed--${team.place}`}>
                    #{team.place}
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
                </Link>
                <span className="playoff-picture-pts">
                  {formatScore(team.totalPoints)}
                  <span className="playoff-picture-pts-units"> pts</span>
                </span>
                <HprojOddsPctLink
                  loading={oddsState === 'loading'}
                  pct={odds ? odds.winPct : null}
                  count={odds ? odds.winCount : null}
                  total={odds ? odds.iterations : null}
                  title={`${team.teamName} chance to win the playoffs`}
                  className="playoff-standings-win"
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <HomeCard className={`playoff-standings-card ${PLAYOFF_HOME_CARD_CLASS}`}>
      <div className="home-card-inner">
        <div className="home-card-title-row">
          <h2 className="home-card-title">🏆 Playoffs</h2>
          <Link className="active-playoffs-link" to="/yoffs">
            View Playoffs →
          </Link>
        </div>
        {body}
      </div>
    </HomeCard>
  );
}

export default CumulativePlayoffCard;
