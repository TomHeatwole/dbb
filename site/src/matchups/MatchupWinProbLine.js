import React from 'react';
import { winProbHeat } from './matchupWinProbColor';

/**
 * Classic matchup win% under the two team headers: 64% vs 36% + split bar.
 */
export default function MatchupWinProbLine({
  leftPct,
  rightPct,
  live = false,
  scope = 'week',
  onScopeChange = null,
  weekPhrase = 'this week',
  weekToggleLabel = 'This week',
  seasonPhrase = null,
  loading = false,
}) {
  const left = Number(leftPct);
  const right = Number(rightPct);
  const ready = Number.isFinite(left) && Number.isFinite(right);
  if (!loading && !ready) return null;

  const leftHeat = ready ? winProbHeat(left) : null;
  const rightHeat = ready ? winProbHeat(right) : null;
  const seasonScope = scope === 'season';
  const phrase = weekPhrase || 'this week';
  const label = ready
    ? (seasonScope
      ? `${left}% vs ${right}% chance to lead ${seasonPhrase || `through ${phrase}`}`
      : `${left}% vs ${right}% chance to outscore ${phrase}`)
    : 'Loading win probability';

  return (
    <div
      className={`yoffs-matchup-winprob${live && !loading ? ' yoffs-matchup-winprob--live' : ''}${loading ? ' yoffs-matchup-winprob--loading' : ''}`}
      title={loading
        ? 'Loading projections'
        : (live
          ? `${label}. Live Proj: completed / Out players lock; live games scale remaining time.`
          : `${label}. Hwang Proj: residual draws, then best-ball lineup.`)}
      aria-busy={loading ? 'true' : undefined}
    >
      {typeof onScopeChange === 'function' ? (
        <div className="yoffs-matchup-winprob-toggle" role="group" aria-label="Compare">
          <button
            type="button"
            className={`yoffs-matchup-winprob-toggle-btn${scope === 'week' ? ' is-active' : ''}`}
            aria-pressed={scope === 'week'}
            onClick={() => onScopeChange('week')}
          >
            {weekToggleLabel || 'This week'}
          </button>
          <button
            type="button"
            className={`yoffs-matchup-winprob-toggle-btn${seasonScope ? ' is-active' : ''}`}
            aria-pressed={seasonScope}
            onClick={() => onScopeChange('season')}
          >
            Cumulative
          </button>
        </div>
      ) : null}
      {loading ? (
        <>
          <div className="yoffs-matchup-winprob-pcts" aria-hidden="true">
            <span className="yoffs-matchup-skel yoffs-matchup-skel--pct" />
            <span className="yoffs-matchup-winprob-vs">vs</span>
            <span className="yoffs-matchup-skel yoffs-matchup-skel--pct" />
          </div>
          <div
            className="yoffs-matchup-winprob-bar yoffs-matchup-winprob-bar--loading"
            role="status"
            aria-label="Loading win probability"
          />
        </>
      ) : (
        <>
          <div className="yoffs-matchup-winprob-pcts">
            <span
              className="yoffs-matchup-winprob-pct yoffs-matchup-winprob-pct--left"
              style={{ color: leftHeat.css, textShadow: leftHeat.glow }}
            >
              {left}%
            </span>
            <span className="yoffs-matchup-winprob-vs">
              {live ? <span className="hproj-hint-live-dot" aria-hidden="true" /> : null}
              vs
            </span>
            <span
              className="yoffs-matchup-winprob-pct yoffs-matchup-winprob-pct--right"
              style={{ color: rightHeat.css, textShadow: rightHeat.glow }}
            >
              {right}%
            </span>
          </div>
          <div
            className="yoffs-matchup-winprob-bar"
            role="img"
            aria-label={label}
          >
            <div
              className="yoffs-matchup-winprob-bar-fill yoffs-matchup-winprob-bar-fill--left"
              style={{
                flexGrow: left,
                background: leftHeat.css,
              }}
            />
            <div className="yoffs-matchup-winprob-bar-break" aria-hidden="true" />
            <div
              className="yoffs-matchup-winprob-bar-fill yoffs-matchup-winprob-bar-fill--right"
              style={{
                flexGrow: right,
                background: rightHeat.css,
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}
