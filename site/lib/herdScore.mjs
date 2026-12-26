/**
 * Herd scoring, Mad Cow, and win checks.
 * players: [{ id, score }]
 * groups: array of arrays of player ids that the judge marked equivalent
 */

export const WIN_SCORE = 8;

export function indexGroups(playerIds, groups) {
  const sizeByPlayer = Object.fromEntries(playerIds.map((id) => [id, 1]));
  const normalized = [];
  const seen = new Set();

  for (const group of groups || []) {
    const members = [...new Set((group || []).filter((id) => playerIds.includes(id) && !seen.has(id)))];
    if (!members.length) continue;
    members.forEach((id) => seen.add(id));
    members.forEach((id) => {
      sizeByPlayer[id] = members.length;
    });
    normalized.push(members);
  }

  for (const id of playerIds) {
    if (!seen.has(id)) normalized.push([id]);
  }

  return { groups: normalized, sizeByPlayer };
}

export function scoreRound(playerIds, groups) {
  const { groups: normalized, sizeByPlayer } = indexGroups(playerIds, groups);
  const max = Math.max(1, ...playerIds.map((id) => sizeByPlayer[id] || 1));
  const nobodyMatched = max < 2;
  const everyoneHasMax = playerIds.length > 0 && playerIds.every((id) => (sizeByPlayer[id] || 1) === max);
  const scorers = !nobodyMatched && !everyoneHasMax
    ? playerIds.filter((id) => (sizeByPlayer[id] || 1) === max)
    : [];
  const unmatched = playerIds.filter((id) => (sizeByPlayer[id] || 1) < 2);
  const madCowId = unmatched.length === 1 ? unmatched[0] : null;

  return {
    groups: normalized,
    sizeByPlayer,
    max,
    scorers,
    madCowId,
    nobodyMatched,
    everyoneHasMax,
  };
}

export function applyScores(players, scorers) {
  const scored = new Set(scorers);
  return players.map((player) => ({
    ...player,
    score: Number(player.score || 0) + (scored.has(player.id) ? 1 : 0),
  }));
}

export function findWinner(players, madCowId, targetScore = WIN_SCORE, goalReachedOrder = []) {
  const goal = Math.max(1, Number(targetScore) || WIN_SCORE);
  const eligible = players.filter((player) => player.id !== madCowId);
  if (!eligible.length) return null;
  const top = Math.max(...eligible.map((player) => Number(player.score || 0)));
  if (top < goal) return null;
  const leaders = eligible.filter((player) => Number(player.score || 0) === top);
  if (leaders.length === 1) return leaders[0];

  const order = Array.isArray(goalReachedOrder) ? goalReachedOrder : [];
  const leaderIds = new Set(leaders.map((player) => player.id));
  for (const id of order) {
    if (leaderIds.has(id)) {
      return leaders.find((player) => player.id === id) || null;
    }
  }
  return null;
}

/** Who crossed the goal line first (for ties at the top). */
export function appendGoalReachedOrder(
  prevPlayers,
  nextPlayers,
  madCowId,
  targetScore,
  prevOrder = [],
  scorerIds = [],
) {
  const goal = Math.max(1, Number(targetScore) || WIN_SCORE);
  const order = [...prevOrder];
  const seen = new Set(order);
  const prevById = Object.fromEntries(
    (prevPlayers || []).map((player) => [player.id, Number(player.score || 0)]),
  );
  const visit = [];
  for (const id of scorerIds || []) {
    const row = (nextPlayers || []).find((player) => player.id === id);
    if (row) visit.push(row);
  }
  for (const player of nextPlayers || []) {
    if (!visit.some((row) => row.id === player.id)) visit.push(player);
  }
  for (const player of visit) {
    if (player.id === madCowId) continue;
    const before = prevById[player.id] ?? 0;
    const after = Number(player.score || 0);
    if (before < goal && after >= goal && !seen.has(player.id)) {
      order.push(player.id);
      seen.add(player.id);
    }
  }
  return order;
}

export function goalReachedOrderFromHistory(playerIds, history, madCowId, targetScore = WIN_SCORE) {
  const goal = Math.max(1, Number(targetScore) || WIN_SCORE);
  const order = [];
  const seen = new Set();
  const running = Object.fromEntries(playerIds.map((id) => [id, 0]));
  let pink = madCowId || null;

  for (const round of history || []) {
    if (round?.skipped) continue;
    if (round.roundMadCowId) pink = round.roundMadCowId;
    for (const id of round.scorers || []) {
      if (!playerIds.includes(id)) continue;
      const before = running[id];
      running[id] += 1;
      if (id !== pink && before < goal && running[id] >= goal && !seen.has(id)) {
        order.push(id);
        seen.add(id);
      }
    }
  }
  return order;
}

/** Client reveal beats: merge → groups/+1 → optional mad cow → optional winner (no scoreboard dwell). */
export const REVEAL_BEAT_MS = {
  merge: 500,
  groups: 1200,
  /** Settled groups (+1) before mad cow or auto-advance. */
  scored: 3000,
  slide: 2600,
};

export function revealDurationMs(_playerCount, extras = {}) {
  let ms = REVEAL_BEAT_MS.merge + REVEAL_BEAT_MS.groups + REVEAL_BEAT_MS.scored;
  if (extras.newMadCow) ms += REVEAL_BEAT_MS.slide;
  if (extras.winnerId) ms += REVEAL_BEAT_MS.slide;
  return ms + 400;
}

export function replayHistory(playerIds, history) {
  const scores = Object.fromEntries(playerIds.map((id) => [id, 0]));
  let madCowId = null;
  for (const round of history || []) {
    if (round?.skipped) continue;
    for (const id of round?.scorers || []) {
      if (id in scores) scores[id] += 1;
    }
    if (round?.roundMadCowId) madCowId = round.roundMadCowId;
  }
  return { scores, madCowId };
}
