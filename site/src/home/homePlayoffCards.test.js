import { homePlayoffCards } from './homePlayoffCards';

describe('homePlayoffCards', () => {
  it('keeps the playoff picture through week 14 of a cumulative season', () => {
    expect(homePlayoffCards({ week: 14, season: 2026 })).toEqual({
      mode: 'picture',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: false,
      showBubbleCard: true,
    });
  });

  it('never shows matchups or a championship in a cumulative season', () => {
    expect(homePlayoffCards({ week: 15, season: 2026 }).mode).toBe('picture');
    expect(homePlayoffCards({ week: 17, season: 2026 })).toMatchObject({
      mode: 'picture',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: false,
      showBubbleCard: false,
    });
    expect(homePlayoffCards({ week: 16, season: 2024 }).showPlayoffMatchupsCard).toBe(false);
  });

  it('waits until week 14 is complete before bracket matchups', () => {
    expect(homePlayoffCards({ week: 14, season: 2025 })).toMatchObject({
      mode: 'picture',
      showPlayoffMatchupsCard: false,
      showBubbleCard: true,
    });
    expect(homePlayoffCards({ week: 15, season: 2025 })).toMatchObject({
      mode: 'matchups',
      showPlayoffMatchupsCard: true,
      showChampionshipCard: false,
      showBubbleCard: false,
    });
    expect(homePlayoffCards({ week: 16, season: '2025' }).mode).toBe('matchups');
  });

  it('shows the championship card only for a bracket week 17', () => {
    expect(homePlayoffCards({ week: 17, season: 2025 })).toMatchObject({
      mode: 'championship',
      showPlayoffMatchupsCard: false,
      showChampionshipCard: true,
      showBubbleCard: false,
    });
  });
});
