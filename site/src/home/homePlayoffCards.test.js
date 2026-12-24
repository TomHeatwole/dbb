import fs from 'fs';
import path from 'path';
import { homePlayoffCards, PLAYOFF_HOME_CARD_CLASS } from './homePlayoffCards';

describe('homePlayoffCards', () => {
  it('keeps the playoff picture through week 14 of a cumulative season', () => {
    expect(homePlayoffCards({ week: 14, season: 2026 })).toEqual({
      mode: 'picture',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: false,
      showCumulativeStandingsCard: false,
      showPlayoffWeekScoresCard: false,
      playoffChrome: false,
      playoffCardClass: '',
      showBubbleCard: true,
      showTankRaceCard: true,
      showDraftPreviewCard: false,
    });
  });

  it('shows both cumulative playoff cards, with gold chrome, once week 15 starts', () => {
    expect(homePlayoffCards({ week: 15, season: 2026 })).toEqual({
      mode: 'standings',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: false,
      showCumulativeStandingsCard: true,
      showPlayoffWeekScoresCard: true,
      playoffChrome: true,
      playoffCardClass: PLAYOFF_HOME_CARD_CLASS,
      showBubbleCard: false,
      showTankRaceCard: false,
      showDraftPreviewCard: true,
    });
    expect(homePlayoffCards({ week: 17, season: 2026 })).toMatchObject({
      mode: 'standings',
      showPlayoffWeekScoresCard: true,
      playoffChrome: true,
      showTankRaceCard: false,
      showDraftPreviewCard: true,
    });
    expect(homePlayoffCards({ week: 16, season: 2024 })).toMatchObject({
      mode: 'standings',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: false,
      playoffChrome: true,
    });
  });

  it('does not gold-tint the pre-playoff home page or a bracket season', () => {
    expect(homePlayoffCards({ week: 13, season: 2026 }).playoffChrome).toBe(false);
    expect(homePlayoffCards({ week: 15, season: 2025 })).toMatchObject({
      mode: 'matchups',
      showPlayoffWeekScoresCard: false,
      playoffChrome: false,
      playoffCardClass: '',
    });
  });

  it('paints the playoff card class with a warm gold tint and outline', () => {
    const css = fs.readFileSync(path.join(__dirname, 'Home.css'), 'utf8');
    const at = css.indexOf(`.${PLAYOFF_HOME_CARD_CLASS}`);
    expect(at).toBeGreaterThan(-1);
    const block = css.slice(at, at + 500);
    expect(block).toContain('236, 201, 75');
    expect(block).toContain('border-color');
    expect(block).toContain('box-shadow');
  });

  it('waits until week 14 is complete before bracket matchups', () => {
    expect(homePlayoffCards({ week: 14, season: 2025 })).toMatchObject({
      mode: 'picture',
      showPlayoffMatchupsCard: false,
      showBubbleCard: true,
      showTankRaceCard: true,
      showDraftPreviewCard: false,
      playoffChrome: false,
    });
    expect(homePlayoffCards({ week: 15, season: 2025 })).toMatchObject({
      mode: 'matchups',
      showPlayoffMatchupsCard: true,
      showChampionshipCard: false,
      showBubbleCard: false,
      showTankRaceCard: false,
      showDraftPreviewCard: true,
    });
    expect(homePlayoffCards({ week: 16, season: '2025' }).mode).toBe('matchups');
  });

  it('shows the championship card only for a bracket week 17', () => {
    expect(homePlayoffCards({ week: 17, season: 2025 })).toMatchObject({
      mode: 'championship',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: true,
      showBubbleCard: false,
      playoffChrome: false,
    });
  });
});
