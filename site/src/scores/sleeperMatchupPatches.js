/**
 * One-off Sleeper matchup.players holes.
 *
 * Apply on read, never write back to cache. Each patch is a set-union: if
 * Sleeper already has the player, this is a no-op.
 */

export const SLEEPER_MATCHUP_PLAYER_PATCHES = [
  {
    // 2026 week 12 (Rams), not week 11 (GB bye — Sleeper already had him).
    // Christian Watson stayed on KobeCopters' live roster after a Wednesday
    // concussion but vanished from that week's matchup.players / players_points.
    season: '2026',
    week: 12,
    rosterId: 7,
    playerId: '8167',
  },
];

function playerIdsOnEntry(entry) {
  const ids = new Set();
  for (const pid of entry.players || []) {
    if (pid != null && String(pid) !== '0') ids.add(String(pid));
  }
  return ids;
}

/**
 * @param {Array|null|undefined} weekArr
 * @param {string|number} season
 * @param {string|number} week
 * @returns {Array|null|undefined}
 */
export function applySleeperMatchupPlayerPatches(weekArr, season, week) {
  if (!Array.isArray(weekArr)) return weekArr;

  const seasonStr = String(season);
  const weekNum = Number(week);
  if (!Number.isFinite(weekNum)) return weekArr;

  const patches = SLEEPER_MATCHUP_PLAYER_PATCHES.filter(
    (p) => p.season === seasonStr && Number(p.week) === weekNum,
  );
  if (!patches.length) return weekArr;

  let changed = false;
  const next = weekArr.map((entry) => {
    if (!entry || entry.roster_id == null) return entry;
    const rosterPatches = patches.filter(
      (p) => Number(p.rosterId) === Number(entry.roster_id),
    );
    if (!rosterPatches.length) return entry;

    const existing = playerIdsOnEntry(entry);
    const toAdd = rosterPatches
      .map((p) => String(p.playerId))
      .filter((id) => id && id !== '0' && !existing.has(id));
    if (!toAdd.length) return entry;

    changed = true;
    const players = Array.isArray(entry.players) ? entry.players.slice() : [];
    const players_points = { ...(entry.players_points || {}) };
    for (const id of toAdd) {
      players.push(id);
      if (players_points[id] == null) players_points[id] = 0;
    }
    return { ...entry, players, players_points };
  });

  return changed ? next : weekArr;
}
