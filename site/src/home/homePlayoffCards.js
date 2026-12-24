import { PLAYOFF_FORMAT_BRACKET, playoffFormatForSeason } from '../scenarios/playoffStandings';

/** First week of the playoffs. Week 14 is still the regular season until it is complete. */
export const PLAYOFF_START_WEEK = 15;
export const CHAMPIONSHIP_WEEK = 17;

/** Gold tint + outline. Only the two cumulative playoff-week cards use this. */
export const PLAYOFF_HOME_CARD_CLASS = 'home-card--playoffs';

/**
 * Which playoff home card to show.
 *
 * The display week is the calendar week, or one ahead once that week's scoreboard
 * is final. Week 14 and earlier stay on the picture and the full scorecard.
 * Cumulative seasons (2024, 2026+) then show two gold cards: the locked top 4
 * with title odds, and a short card for that week's scores. Bracket seasons
 * (2025) get matchups, then the championship card in week 17.
 * The bubble and Race for the 1.01/1.02 stay until week 14 is complete.
 * After that the next cards are Your Team, the next-year draft preview,
 * Hot Team, and Top PF.
 */
export function homePlayoffCards({ week, season }) {
  const parsed = Number(week);
  const weekNum = Number.isFinite(parsed) ? parsed : null;
  const bracket = playoffFormatForSeason(season) === PLAYOFF_FORMAT_BRACKET;
  const week14Complete = weekNum != null && weekNum >= PLAYOFF_START_WEEK;
  const cumulativePlayoffs = !bracket && week14Complete;

  let mode = 'picture';
  if (bracket && weekNum != null && weekNum >= CHAMPIONSHIP_WEEK) {
    mode = 'championship';
  } else if (bracket && week14Complete) {
    mode = 'matchups';
  } else if (cumulativePlayoffs) {
    mode = 'standings';
  }

  return {
    mode,
    showPlayoffMatchupsCard: mode === 'matchups',
    showChampionshipCard: mode === 'championship',
    showCumulativeStandingsCard: mode === 'standings',
    showPlayoffWeekScoresCard: cumulativePlayoffs,
    playoffChrome: cumulativePlayoffs,
    playoffCardClass: cumulativePlayoffs ? PLAYOFF_HOME_CARD_CLASS : '',
    showBubbleCard: weekNum == null || !week14Complete,
    showTankRaceCard: weekNum == null || !week14Complete,
    showDraftPreviewCard: week14Complete,
  };
}
