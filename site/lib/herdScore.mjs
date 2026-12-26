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

export function findWinner(players, madCowId, targetScore = WIN_SCORE) {
  const goal = Math.max(1, Number(targetScore) || WIN_SCORE);
  const eligible = players.filter((player) => player.id !== madCowId);
  if (!eligible.length) return null;
  const top = Math.max(...eligible.map((player) => Number(player.score || 0)));
  if (top < goal) return null;
  const leaders = eligible.filter((player) => Number(player.score || 0) === top);
  if (leaders.length !== 1) return null;
  return leaders[0];
}

export function revealDurationMs(playerCount, extras = {}) {
  let ms = 10000 + Math.max(3, playerCount) * 1100;
  if (extras.newMadCow) ms += 2600;
  if (extras.winnerId) ms += 2600;
  return ms;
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
