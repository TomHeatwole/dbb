import React from 'react';
import ThisWeeksProjectionsCard from './ThisWeeksProjectionsCard';

function PlayoffWeekScoresCard({ currentWeekOverride = null }) {
  return (
    <ThisWeeksProjectionsCard
      currentWeekOverride={currentWeekOverride}
      playoffFieldOnly
    />
  );
}

export default PlayoffWeekScoresCard;
