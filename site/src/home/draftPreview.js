import {
  PLAYOFF_FORMAT_BRACKET,
  buildFinalStandings,
  playoffFormatForSeason,
} from '../scenarios/playoffStandings';
import { rankLockedPlayoffField } from './playoffFieldRank';

export const DRAFT_PREVIEW_ROUNDS = [1, 2, 3, 4];
export const DRAFT_PREVIEW_TEAM_COUNT = 10;
export const LOCKED_DRAFT_PICK_MAX = 6;

function roundTenth(value) {
  return Math.round((Number(value) || 0) * 10) / 10;
}

function rosterIdsFromTotals(regSeasonTotals) {
  return Object.keys(regSeasonTotals || {})
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id));
}

function rankRegularSeason(regSeasonTotals) {
  return rosterIdsFromTotals(regSeasonTotals)
    .map((rosterId) => ({
      rosterId,
      total: roundTenth(regSeasonTotals[rosterId] ?? regSeasonTotals[String(rosterId)]),
    }))
    .sort((a, b) => b.total - a.total || a.rosterId - b.rosterId);
}

function winPctForRoster(winPctByRoster, rosterId) {
  if (!winPctByRoster) return null;
  const raw = winPctByRoster[rosterId] ?? winPctByRoster[String(rosterId)];
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function fieldHasWinPct(field, winPctByRoster) {
  return (field || []).some((row) => winPctForRoster(winPctByRoster, row.rosterId) != null);
}

/**
 * Re-rank the locked playoff four by title win %. Highest win % is place 1.
 * Ties keep the current playoff-score order.
 */
export function rankPlayoffFieldByWinPct(field, winPctByRoster) {
  return (field || [])
    .map((row) => ({
      ...row,
      winPct: winPctForRoster(winPctByRoster, row.rosterId) ?? 0,
    }))
    .sort((a, b) => b.winPct - a.winPct || a.place - b.place)
    .map((row, index) => ({ ...row, place: index + 1 }));
}

/**
 * Places 5–10 follow week-14 regular-season order (worst team = place 10).
 * Places 1–4 are the playoff field. While playoffs are open, rank them by
 * Hwang Proj title win % when those odds are supplied; otherwise use the
 * playoff totals. Cumulative seasons still seed the field from week 14.
 */
export function previewPlaceToRosterId({
  season,
  regSeasonTotals,
  playoffTotals,
  playoffWeekTotals = null,
  winPctByRoster = null,
} = {}) {
  const format = playoffFormatForSeason(season);
  if (format === PLAYOFF_FORMAT_BRACKET) {
    const standings = buildFinalStandings(regSeasonTotals, playoffTotals, {
      format,
      playoffWeekTotals,
    });
    const placeToRosterId = {};
    for (const row of standings) {
      if (row.place != null && row.rosterId != null) {
        placeToRosterId[row.place] = row.rosterId;
      }
    }
    return placeToRosterId;
  }

  const regular = rankRegularSeason(regSeasonTotals);
  const scoredField = rankLockedPlayoffField(regSeasonTotals, playoffTotals);
  const field = fieldHasWinPct(scoredField, winPctByRoster)
    ? rankPlayoffFieldByWinPct(scoredField, winPctByRoster)
    : scoredField;
  const placeToRosterId = {};
  field.forEach((row) => {
    placeToRosterId[row.place] = row.rosterId;
  });
  const playoffIds = new Set(field.map((row) => row.rosterId));
  let place = 5;
  regular.forEach((row) => {
    if (playoffIds.has(row.rosterId) || place > DRAFT_PREVIEW_TEAM_COUNT) {
      return;
    }
    placeToRosterId[place] = row.rosterId;
    place += 1;
  });
  return placeToRosterId;
}

export function pickNumForPlace(place) {
  return DRAFT_PREVIEW_TEAM_COUNT + 1 - Number(place);
}

export function isProjectedDraftPlace(place, { playoffsComplete = false } = {}) {
  if (playoffsComplete) return false;
  const n = Number(place);
  return n >= 1 && n <= 4;
}

export function playoffThroughWeek(displayWeek) {
  const week = Number(displayWeek);
  if (!Number.isFinite(week)) return 15;
  return Math.max(15, Math.min(17, week));
}

/**
 * Later entries win, so pass the current-season list first and the draft-year
 * league list second.
 */
export function buildTradedPickMap(tradedPicks, draftYear, rounds = DRAFT_PREVIEW_ROUNDS) {
  const wantedRounds = new Set(rounds.map(Number));
  const tradedMap = {};
  (Array.isArray(tradedPicks) ? tradedPicks : []).forEach((pick) => {
    if (!pick) return;
    const seasonStr = pick.season != null ? String(pick.season) : null;
    const roundNum = pick.round != null ? Number(pick.round) : null;
    const originalRid = pick.roster_id != null ? Number(pick.roster_id) : null;
    const ownerRid = pick.owner_id != null ? Number(pick.owner_id) : null;
    if (seasonStr !== String(draftYear)) return;
    if (!Number.isFinite(roundNum) || !wantedRounds.has(roundNum)) return;
    if (!Number.isFinite(originalRid) || !Number.isFinite(ownerRid)) return;
    tradedMap[`${seasonStr}-${roundNum}-${originalRid}`] = ownerRid;
  });
  return tradedMap;
}

export function mergeTradedPickLists(seasonPicks, draftYearPicks) {
  return [
    ...(Array.isArray(seasonPicks) ? seasonPicks : []),
    ...(Array.isArray(draftYearPicks) ? draftYearPicks : []),
  ];
}

function teamInfo(rosterMap, rosterId) {
  if (rosterId == null) return null;
  return rosterMap?.[rosterId] || rosterMap?.[String(rosterId)] || null;
}

function avatarFromInfo(info) {
  const user = info && info.user;
  if (!user) return null;
  return user.team_avatar_url || user.user_avatar_url || user.avatar_url || null;
}

function teamNameFromInfo(info, rosterId) {
  if (info && info.teamName) return info.teamName;
  return rosterId != null ? `Team ${rosterId}` : 'Unknown';
}

export function buildDraftPreviewRounds({
  placeToRosterId,
  tradedMap,
  draftYear,
  rosterMap,
  playoffsComplete = false,
  rounds = DRAFT_PREVIEW_ROUNDS,
  winPctByRoster = null,
} = {}) {
  return rounds.map((round) => {
    const picks = [];
    for (let pickNum = 1; pickNum <= DRAFT_PREVIEW_TEAM_COUNT; pickNum += 1) {
      const place = DRAFT_PREVIEW_TEAM_COUNT + 1 - pickNum;
      const originalRosterId = placeToRosterId?.[place] ?? placeToRosterId?.[String(place)] ?? null;
      const originalInfo = teamInfo(rosterMap, originalRosterId);
      const key = `${draftYear}-${round}-${originalRosterId}`;
      const ownerRosterId = tradedMap && tradedMap[key] != null
        ? tradedMap[key]
        : originalRosterId;
      const ownerInfo = teamInfo(rosterMap, ownerRosterId);
      const projected = isProjectedDraftPlace(place, { playoffsComplete });
      picks.push({
        round,
        pickNum,
        pickLabel: `${round}.${String(pickNum).padStart(2, '0')}`,
        place,
        projected,
        winPct: projected ? winPctForRoster(winPctByRoster, originalRosterId) : null,
        originalRosterId,
        originalTeamName: teamNameFromInfo(originalInfo, originalRosterId),
        originalAvatarUrl: avatarFromInfo(originalInfo),
        ownerRosterId,
        ownerTeamName: teamNameFromInfo(ownerInfo, ownerRosterId),
        ownerAvatarUrl: avatarFromInfo(ownerInfo),
        isTraded: originalRosterId != null
          && ownerRosterId != null
          && Number(ownerRosterId) !== Number(originalRosterId),
      });
    }
    return { round, picks };
  });
}
