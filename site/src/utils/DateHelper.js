// DateHelper.js
// Utility to get the current year as a string

import {
  SEASON_START_DAY,
  CURRENT_WEEK_OVERRIDE,
  PREVIOUS_CURRENT_WEEK_OVERRIDE,
  PREVIOUS_YEARS,
  SIMULATE_WEEK1_DONE,
} from './global_constants';
import { readAdminBlob } from './database';

function getClockYear() {
  return String(new Date().getFullYear());
}

export function getEffectiveCurrentSeasonYear() {
  try {
    const keys = Object.keys(PREVIOUS_YEARS || {});
    const years = keys
      .map((k) => Number(k))
      .filter((n) => Number.isFinite(n) && n > 1900 && n < 3000);
    if (!years.length) {
      return getClockYear();
    }
    const maxPrev = Math.max(...years);
    return String(maxPrev + 1);
  } catch (_) {
    return getClockYear();
  }
}

export function getCurrentYear() {
  // "Current season year" is settings-driven, not calendar-driven:
  // it is always max(PREVIOUS_YEARS) + 1.
  return getEffectiveCurrentSeasonYear();
}

export const CURRENT_YEAR = getCurrentYear();

function parseSeasonStart(targetYear) {
  const [month, day] = String(SEASON_START_DAY || '09/09').split('/').map(Number);
  return new Date(Number(targetYear), month - 1, day);
}

function clampWeek(n, min, max) {
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  return Math.max(min, Math.min(max, v));
}

function isCurrentSeasonQuery(season) {
  return season == null || String(season) === String(getCurrentYear());
}

/** Week 1 complete / Week 2 not started — current-season debug pin only. */
function afterWeek1Sim(season) {
  return Boolean(SIMULATE_WEEK1_DONE) && isCurrentSeasonQuery(season);
}

/** Debug override for the season being queried, if any. */
function weekOverrideForSeason(season) {
  const isCurrent = isCurrentSeasonQuery(season);
  if (isCurrent && CURRENT_WEEK_OVERRIDE != null) {
    return clampWeek(CURRENT_WEEK_OVERRIDE, 1, 17);
  }
  const isPrevious = season && String(season) !== String(getCurrentYear());
  if (isPrevious && PREVIOUS_CURRENT_WEEK_OVERRIDE != null) {
    return clampWeek(PREVIOUS_CURRENT_WEEK_OVERRIDE, 1, 17);
  }
  return null;
}

export function getCurrentNFLWeek(season = null) {
  if (afterWeek1Sim(season)) return 2;
  const override = weekOverrideForSeason(season);
  if (override != null) return override;

  const now = new Date();
  const effectiveCurrentSeasonYear = Number(getCurrentYear());
  const targetYear = season ? Number(season) : effectiveCurrentSeasonYear;
  const seasonStart = parseSeasonStart(targetYear);
  const isPreviousSeason = season && String(season) !== String(getCurrentYear());

  // If before season start (and no override), return 1
  if (!isPreviousSeason && now < seasonStart) return 1;

  // Compute days since season start
  const daysSinceStart = Math.floor((now - seasonStart) / (1000 * 60 * 60 * 24));
  // Week 1 is days 0-6, week 2 is 7-13, etc.
  const week = Math.floor(daysSinceStart / 7) + 1;
  return Math.min(week, 17);
}

// Number of weeks for which Tuesday has passed relative to each week start (Thu)
export function getCompletedWeeksCount(season = null) {
  if (afterWeek1Sim(season)) return 1;
  const override = weekOverrideForSeason(season);
  if (override != null) {
    // Debug pin: treat override as both current week and completed-weeks snapshot
    // so preseason checks (=== 0) and in-season UIs flip together.
    return clampWeek(override, 0, 17);
  }

  const now = new Date();
  const effectiveCurrentSeasonYear = Number(getCurrentYear());
  const targetYear = season ? Number(season) : effectiveCurrentSeasonYear;
  const seasonStart = parseSeasonStart(targetYear);
  const isPreviousSeason = season && String(season) !== String(getCurrentYear());

  if (!isPreviousSeason && now < seasonStart) {
    return 0;
  }

  const MS_PER_DAY = 1000 * 60 * 60 * 24;
  const daysSinceStart = Math.floor((now - seasonStart) / MS_PER_DAY);
  // A week is completed once Tuesday has begun (after Monday Night Football).
  // Week w starts at seasonStart + 7*(w-1); threshold is +6 days (Tue 00:00 local).
  // Derivation: count weeks w such that now >= start + 7*w + 6
  // => w <= (daysSinceStart - 6) / 7; number of such weeks = floor((daysSinceStart - 6)/7) + 1
  const WEEK_COMPLETE_OFFSET_DAYS = 6;
  const raw = Math.floor((daysSinceStart - WEEK_COMPLETE_OFFSET_DAYS) / 7) + 1;
  return Math.max(0, Math.min(17, raw));
}

/**
 * Completed weeks for home cumulative cards. Home passes the display week
 * (the calendar week, or one ahead once that week's scoreboard is final).
 * The last finished week is one less. Calendar completion waits until Tuesday,
 * so a display week that has already moved on may count one week past that
 * threshold — the Monday night after the slate is final — and no further.
 */
export function getHomeCardCompletedWeeks(season = null, currentWeekOverride = null) {
  const baseCompleted = getCompletedWeeksCount(season);
  if (currentWeekOverride == null) {
    return Math.max(0, Math.min(17, baseCompleted));
  }
  const parsed = Number(currentWeekOverride);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return Math.max(0, Math.min(17, baseCompleted));
  }
  const fromDisplayWeek = Math.max(0, parsed - 1);
  const ceiling = Math.min(17, baseCompleted + 1);
  return Math.max(0, Math.min(fromDisplayWeek, ceiling));
}

/** Kickoff instant for Week 1 — Wed Sep 9, 2026 @ 8:20 PM ET (SEA vs NE). */
export function getWeek1KickoffMs() {
  // Hardcoded so a stale SITE_SETTINGS date (09/04) cannot override the 2026 opener.
  const ts = Date.parse('2026-09-09T20:20:00-04:00');
  return Number.isFinite(ts) ? ts : null;
}

/**
 * True before Week 1 kickoff. Past seasons are never "preseason".
 * This is NOT "zero weeks completed" — that stays true through all of Week 1.
 */
export function isPreSeason(season = null) {
  const target = season == null ? CURRENT_YEAR : season;
  if (String(target) !== String(CURRENT_YEAR)) return false;

  if (afterWeek1Sim(CURRENT_YEAR)) return false;
  const override = weekOverrideForSeason(CURRENT_YEAR);
  if (override != null) {
    return Number(override) <= 0;
  }

  const kickoffMs = getWeek1KickoffMs();
  if (Number.isFinite(kickoffMs)) {
    return Date.now() < kickoffMs;
  }

  return new Date() < parseSeasonStart(CURRENT_YEAR);
}

/** True once Week 1 kickoff (or CURRENT_WEEK_OVERRIDE) says the active season is underway. */
export function hasSeasonStarted(season = null) {
  return !isPreSeason(season);
}

/**
 * Local instant when `weekNum` is final: Tuesday 00:00 after that week's Monday night game.
 * Same offset as getCompletedWeeksCount / isCurrentWeekCompletedByDate.
 */
export function getWeekFinalMs(weekNum, season = null) {
  const effectiveCurrentSeasonYear = Number(getCurrentYear());
  const targetYear = season ? Number(season) : effectiveCurrentSeasonYear;
  const seasonStart = parseSeasonStart(targetYear);
  const week = clampWeek(weekNum, 1, 17) || 1;
  const weekStartMs = seasonStart.getTime() + (week - 1) * 7 * 24 * 60 * 60 * 1000;
  return weekStartMs + 6 * 24 * 60 * 60 * 1000;
}

// Whether the current week (per getCurrentNFLWeek) has completed (i.e., Tuesday has passed)
export function isCurrentWeekCompletedByDate(season = null) {
  if (afterWeek1Sim(season)) return false;
  const override = weekOverrideForSeason(season);
  if (override != null) {
    // Debug pin: treat as a static completed snapshot for previous seasons;
    // for current-season override, treat the pinned week as still in progress.
    const isPrevious = season && String(season) !== String(getCurrentYear());
    return !!isPrevious;
  }

  const now = new Date();
  const effectiveCurrentSeasonYear = Number(getCurrentYear());
  const targetYear = season ? Number(season) : effectiveCurrentSeasonYear;
  const seasonStart = parseSeasonStart(targetYear);
  const isPreviousSeason = season && String(season) !== String(getCurrentYear());

  if (!isPreviousSeason && now < seasonStart) {
    return false;
  }

  return now.getTime() >= getWeekFinalMs(getCurrentNFLWeek(season), season);
}

// Default DB-aware version: checks admin overrides first, then falls back to date-based logic
export async function isCurrentWeekCompleted(season = null) {
  if (afterWeek1Sim(season)) return false;
  try {
    const yearStr = String(season || getCurrentYear());
    const weekNum = getCurrentNFLWeek(season);
    const admin = await readAdminBlob();
    // New schema: admin holds arrays like "2025_completed_weeks": [1,2,...]
    const completedKey = `${yearStr}_completed_weeks`;
    if (admin && Array.isArray(admin[completedKey])) {
      return admin[completedKey].includes(Number(weekNum));
    }
  } catch (_) {}
  const byDate = isCurrentWeekCompletedByDate(season);
  return byDate;
}

// Back-compat alias
export async function isCurrentWeekCompletedDbAware(season = null) {
  return isCurrentWeekCompleted(season);
}

export const getDefaultDisplayWeek = function(season) {
  const isCurrentSeason = season === CURRENT_YEAR || season === null;
  return isCurrentSeason ? getCurrentNFLWeek() : 17;
};

// Check if we're in the post-season, pre-draft state for a given season.
// This is the window after Week 17 completes but before the NFL rookie draft happens.
// During this time, we can show exact draft pick numbers (e.g., "2026 1.03") instead of generic rounds.
export function isPostSeasonPreDraft(season = null) {
  const targetSeason = season || CURRENT_YEAR;
  const isCurrentSeason = String(targetSeason) === String(CURRENT_YEAR);
  
  if (!isCurrentSeason) {
    // For past seasons, never show specific pick numbers
    return false;
  }
  
  const completedWeeks = getCompletedWeeksCount(targetSeason);
  
  // Post-season state: Week 17 is complete
  // TODO: In the future, we may want to add an explicit flag to indicate when the NFL draft has occurred
  // For now, we assume if Week 17 is done in the current season, we're in this state
  return Number.isFinite(completedWeeks) && completedWeeks >= 17;
}

/**
 * Whether the current season's rookie draft has finished.
 * Uses Sleeper status when available; falls back to calendar (May+) in preseason.
 */
export function isCurrentYearRookieDraftDone(rookieDraftComplete = false) {
  if (rookieDraftComplete) return true;
  const completedWeeks = getCompletedWeeksCount(CURRENT_YEAR);
  if (completedWeeks > 0) return true;
  // NFL rookie draft finishes in late April; from May onward treat it as done.
  return new Date().getMonth() >= 4;
}

/**
 * Min/max draft seasons for future pick inventory (3 consecutive drafts).
 * e.g. after the 2026 draft: 2027–2029.
 */
export function getFuturePickSeasonRange(rookieDraftComplete = false) {
  const currentYearNum = Number(CURRENT_YEAR);
  const preSeason = isPreSeason(CURRENT_YEAR);
  const currentYearDraftDone = isCurrentYearRookieDraftDone(rookieDraftComplete);
  const minSeason = currentYearNum + (currentYearDraftDone ? 1 : 0);
  return {
    minSeason,
    maxSeason: minSeason + 2,
    isPreSeason: preSeason,
    currentYearDraftDone,
  };
}

export function getNextDraftYear(rookieDraftComplete = false) {
  const { isPreSeason: preSeason, currentYearDraftDone } = getFuturePickSeasonRange(rookieDraftComplete);
  if (preSeason && !currentYearDraftDone) return String(CURRENT_YEAR);
  return String(Number(CURRENT_YEAR) + 1);
}

// Decide if we should poll current week's data based on ESPN scoreboard json
// Conditions:
// 1) Any game shows an in-progress status
// 2) Any game start time is <= now (kickoff reached)
export function shouldPollCurrentWeek(espnScoreboardJson) {
  try {
    if (!espnScoreboardJson || !Array.isArray(espnScoreboardJson.events)) { return false; }
    const now = Date.now();
    // removed debug log
    for (const ev of espnScoreboardJson.events) {
      const comps = ev && ev.competitions;
      const comp = Array.isArray(comps) && comps.length ? comps[0] : null;
      if (!comp) { continue; }
      // Status check
      const status = comp.status || (ev && ev.status) || null;
      const type = status && status.type ? status.type : (ev && ev.status && ev.status.type ? ev.status.type : null);
      const state = type && type.state ? String(type.state).toLowerCase() : '';
      const isLive = state === 'in' || state === 'inprogress' || state === 'in_progress' || state === 'live';
      const isFinal = state === 'final' || state === 'post' || state === 'postgame' || state === 'status_final' || state === 'complete' || state === 'end';
      if (isLive) {
        // removed debug log
        return true;
      }
      // Kickoff window checks
      const dateStr = comp.date || (ev && ev.date);
      if (dateStr) {
        const kick = Date.parse(dateStr);
        if (!isNaN(kick)) {
          const GAME_WINDOW_MS = 6 * 60 * 60 * 1000; // up to ~6h after kickoff counts as potentially live
          const PRE_WINDOW_MS = 2 * 60 * 60 * 1000;  // within 2h before kickoff
          // If kickoff already passed but not marked final, only treat as live within game window
          if (!isFinal && kick <= now && (now - kick) <= GAME_WINDOW_MS) {
            // removed debug log
            return true;
          }
          // If kickoff upcoming soon, start polling ahead of time
          if (!isFinal && kick > now && (kick - now) <= PRE_WINDOW_MS) {
            // removed debug log
            return true;
          }
        }
      }
    }
    // removed debug log
    return false;
  } catch (_) {
    return false;
  }
}
