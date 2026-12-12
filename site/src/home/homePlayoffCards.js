import { PLAYOFF_FORMAT_BRACKET, playoffFormatForSeason } from '../scenarios/playoffStandings';

/** First week of the playoffs. Week 14 is still the regular season until it is complete. */
export const PLAYOFF_START_WEEK = 15;
export const CHAMPIONSHIP_WEEK = 17;

/**
 * Which playoff home card to show.
 *
 * The display week is the calendar week, or one ahead once that week's scoreboard
 * is final. Bracket seasons (2025) get head-to-head matchups only after week 14
 * is complete, and the championship card from week 17. Cumulative seasons
 * (2024, 2026+) have no matchups, so the playoff picture stays up.
 * The bubble stays until week 14 is complete.
 */
export function homePlayoffCards({ week, season }) {
  const parsed = Number(week);
  const weekNum = Number.isFinite(parsed) ? parsed : null;
  const bracket = playoffFormatForSeason(season) === PLAYOFF_FORMAT_BRACKET;
  const week14Complete = weekNum != null && weekNum >= PLAYOFF_START_WEEK;

  let mode = 'picture';
  if (bracket && weekNum != null && weekNum >= CHAMPIONSHIP_WEEK) {
    mode = 'championship';
  } else if (bracket && week14Complete) {
    mode = 'matchups';
  }

  return {
    mode,
    showPlayoffMatchupsCard: mode === 'matchups',
    showChampionshipCard: mode === 'championship',
    showBubbleCard: weekNum == null || !week14Complete,
  };
}
