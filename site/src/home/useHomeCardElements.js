import React, { useMemo } from 'react';
import ActivePlayoffsCard from './ActivePlayoffsCard';
import ChampionshipCard from './ChampionshipCard';
import CurrentPlayoffPictureCard from './CurrentPlayoffPictureCard';
import CumulativePlayoffCard from './CumulativePlayoffCard';
import PlayoffWeekScoresCard from './PlayoffWeekScoresCard';
import BubbleCard from './BubbleCard';
import HotTeamCard from './HotTeamCard';
import TankRaceCard from './TankRaceCard';
import TopPFRaceCard from './TopPFRaceCard';
import LastWeeksTopPerformanceCard from './LastWeeksTopPerformanceCard';
import ThisWeeksProjectionsCard from './ThisWeeksProjectionsCard';
import AuthHomeCard from './AuthHomeCard';
import PreviousYearRecapCard from './PreviousYearRecapCard';
import RecentTradesCard from './RecentTradesCard';
import RecentWaiversCard from './RecentWaiversCard';
import RookieDraftCard from './RookieDraftCard';
import RookieDraftRecapCard from './RookieDraftRecapCard';
import DraftPreviewCard from './DraftPreviewCard';
import TrendingFreeAgentsCard from './TrendingFreeAgentsCard';
import HwangAICard from './HwangAICard';
import LeagueHistoryCard from './LeagueHistoryCard';

/**
 * Memoized home card elements so HomePage re-renders (week refine, draft flag, etc.)
 * don't recreate JSX for every card and force full subtree reconciliation.
 */
export function useHomeCardElements({
  safeWeekForCards,
  effectiveWeekOverride,
  rookieDraftComplete,
  showThisWeekCard,
  showTrendCards,
  showBubbleCard,
  showPlayoffMatchupsCard,
  showChampionshipCard,
  showCumulativeStandingsCard,
  showPlayoffWeekScoresCard,
  showTankRaceCard,
  showDraftPreviewCard,
}) {
  const auth = useMemo(() => <AuthHomeCard />, []);
  const showFullThisWeekCard = showThisWeekCard && !showPlayoffWeekScoresCard;
  const thisWeek = useMemo(
    () => (showFullThisWeekCard
      ? <ThisWeeksProjectionsCard currentWeekOverride={safeWeekForCards} />
      : null),
    [safeWeekForCards, showFullThisWeekCard]
  );
  const trades = useMemo(() => <RecentTradesCard />, []);
  const waivers = useMemo(() => <RecentWaiversCard />, []);
  const trending = useMemo(() => <TrendingFreeAgentsCard />, []);
  const recap = useMemo(() => <PreviousYearRecapCard />, []);
  const rookieDraft = useMemo(
    () => (rookieDraftComplete ? <RookieDraftRecapCard /> : <RookieDraftCard />),
    [rookieDraftComplete]
  );
  const leagueHistory = useMemo(() => <LeagueHistoryCard />, []);
  const hwangAi = useMemo(() => <HwangAICard />, []);
  const hotTeam = useMemo(
    () => <HotTeamCard currentWeekOverride={safeWeekForCards} />,
    [safeWeekForCards]
  );
  const lastWeek = useMemo(
    () => <LastWeeksTopPerformanceCard currentWeekOverride={effectiveWeekOverride} />,
    [effectiveWeekOverride]
  );
  const topPf = useMemo(
    () => <TopPFRaceCard currentWeekOverride={safeWeekForCards} />,
    [safeWeekForCards]
  );
  const tankRace = useMemo(
    () => <TankRaceCard currentWeekOverride={safeWeekForCards} />,
    [safeWeekForCards]
  );
  const draftPreview = useMemo(
    () => <DraftPreviewCard currentWeekOverride={safeWeekForCards} />,
    [safeWeekForCards]
  );
  const bubble = useMemo(
    () => <BubbleCard currentWeekOverride={safeWeekForCards} />,
    [safeWeekForCards]
  );

  const playoff = useMemo(() => {
    if (showChampionshipCard) {
      return <ChampionshipCard currentWeekOverride={safeWeekForCards} />;
    }
    if (showPlayoffMatchupsCard) {
      return <ActivePlayoffsCard currentWeekOverride={safeWeekForCards} />;
    }
    if (showCumulativeStandingsCard) {
      return <CumulativePlayoffCard currentWeekOverride={safeWeekForCards} />;
    }
    return <CurrentPlayoffPictureCard currentWeekOverride={safeWeekForCards} />;
  }, [
    showChampionshipCard,
    showPlayoffMatchupsCard,
    showCumulativeStandingsCard,
    safeWeekForCards,
  ]);

  const playoffWeekScores = useMemo(
    () => (showPlayoffWeekScoresCard
      ? <PlayoffWeekScoresCard currentWeekOverride={safeWeekForCards} />
      : null),
    [showPlayoffWeekScoresCard, safeWeekForCards]
  );

  const offSeasonDesktopSplit = useMemo(() => ({
    left: [
      ...(showFullThisWeekCard ? [{ id: 'this-week', node: thisWeek }] : []),
      { id: 'trades', node: trades },
      { id: 'waivers', node: waivers },
      { id: 'trending', node: trending },
    ],
    right: [
      { id: 'recap', node: recap },
      { id: 'rookie-draft', node: rookieDraft },
      { id: 'league-history', node: leagueHistory },
      { id: 'hwang-ai', node: hwangAi },
    ],
  }), [
    thisWeek, trades, waivers, trending, recap, rookieDraft, leagueHistory, hwangAi,
    showFullThisWeekCard,
  ]);

  const inSeasonDesktopSplit = useMemo(() => {
    // Cumulative playoffs: two gold cards on top, then Your Team / Draft /
    // Hot Team / Top PF in reading order before the permanent cards.
    if (showPlayoffWeekScoresCard) {
      return {
        left: [
          { id: 'playoffs', node: playoff },
          { id: 'auth', node: auth },
          { id: 'hot-team', node: hotTeam },
          { id: 'last-week', node: lastWeek },
          { id: 'league-history', node: leagueHistory },
        ],
        right: [
          { id: 'playoff-week-scores', node: playoffWeekScores },
          ...(showDraftPreviewCard ? [{ id: 'draft-preview', node: draftPreview }] : []),
          ...(showTrendCards ? [{ id: 'top-pf', node: topPf }] : []),
          { id: 'hwang-ai', node: hwangAi },
        ],
      };
    }

    return {
      left: [
        { id: 'playoffs', node: playoff },
        ...(showDraftPreviewCard ? [{ id: 'draft-preview', node: draftPreview }] : []),
        ...(showTrendCards ? [{ id: 'top-pf', node: topPf }] : []),
        ...(showTrendCards && showTankRaceCard ? [{ id: 'tank', node: tankRace }] : []),
      ],
      right: [
        { id: 'hot-team', node: hotTeam },
        ...(showFullThisWeekCard ? [{ id: 'this-week', node: thisWeek }] : []),
        ...(showBubbleCard ? [{ id: 'bubble', node: bubble }] : []),
        { id: 'last-week', node: lastWeek },
        { id: 'league-history', node: leagueHistory },
        { id: 'hwang-ai', node: hwangAi },
      ],
    };
  }, [
    playoff, playoffWeekScores, auth, topPf, tankRace, draftPreview, hotTeam, thisWeek, bubble, lastWeek,
    leagueHistory, hwangAi,
    showFullThisWeekCard, showPlayoffWeekScoresCard, showTrendCards, showBubbleCard,
    showTankRaceCard, showDraftPreviewCard,
  ]);

  return {
    auth,
    thisWeek,
    trades,
    waivers,
    trending,
    recap,
    rookieDraft,
    leagueHistory,
    hwangAi,
    hotTeam,
    lastWeek,
    topPf,
    tankRace,
    draftPreview,
    bubble,
    playoff,
    playoffWeekScores,
    offSeasonDesktopSplit,
    inSeasonDesktopSplit,
  };
}
