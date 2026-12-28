/**
 * Party-game rooms for /games (Herd, Ransom).
 * Combined onto /api/auth via ?games=1 so Hobby stays under the function cap.
 *
 * GET  /api/games?code=ABCD&token=...&afterMoo=0
 * GET  /api/games?testAccess=1  (Bearer JWT; admin only sees Test Mode)
 * POST /api/games { action: 'create'|'join'|'leave'|'boot'|'peek'|'claim'|'start'|...
 *   |'skip'|'veto'|'vetoResolve'|'dispute'|'override'|'manualJudge'|'nextQuestion'|'resume'|'cancel'|'exitTest'
 *   |'requestLateJoin'|'lateJoinStatus'|'cancelLateJoin'|'approveLateJoin'|'denyLateJoin'
 *   |'editScores'|'editRound'|'setOptions'|'setCowLook'|'chat'|'createTest'|'streamHost', ... }
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { getSql } from './db.mjs';
import { getSessionUser, getAppProfile } from './authServer.mjs';
import { ADMIN_SLEEPER_USERNAMES } from '../src/utils/adminAccounts.js';
import { HERD_NO_ANSWER, isNoAnswer, judgeAnswers } from './herdJudge.mjs';
import { cowLookFromBody, cowLookFromRow } from './herdCowLook.mjs';
import {
  generateBotAnswers,
  pickBotNames,
  randomBotChat,
  randomBotLook,
} from './herdBots.mjs';
import {
  appendGoalReachedOrder,
  applyScores,
  findWinner,
  goalReachedOrderFromHistory,
  replayHistory,
  revealDurationMs,
  scoreRound,
  WIN_SCORE,
} from './herdScore.mjs';
import {
  RANSOM_MIN_PLAYERS,
  RANSOM_WRITE_SEC_DEFAULT,
  advancePhase,
  allNotesIn,
  allVotesIn,
  clampRansomWriteSec,
  matchupVoters,
  normalizeNote,
  noteIsSubmitted,
  openRansomVote,
  publicRansomView,
  randomRansomLook,
  ransomLookFromBody,
  ransomLookFromRow,
  ransomWriteSec,
  setRansomIntroText,
  setRansomScoreboardText,
  setRansomVoteHurry,
  setRansomWriteHurry,
  ransomCanHeart,
  ransomHeartScoreAdjust,
  ransomVoteHurryDue,
  ransomWriteHurryDue,
  ransomWaitingVoters,
  ransomWaitingWriters,
  startRansomIntro,
  startRansomRound,
  tickBots as tickRansomBots,
  tickDeadlines as tickRansomDeadlines,
} from './ransomGame.mjs';
import {
  fallbackRansomIntro,
  fallbackRansomScoreboard,
  fallbackRansomVoteHurry,
  fallbackRansomWriteHurry,
  generateRansomIntro,
  generateRansomScoreboard,
  generateRansomVoteHurry,
  generateRansomWriteHurry,
  ransomLeaders,
} from './ransomIntro.mjs';

const TARGET_SCORE_MIN = 3;
const TARGET_SCORE_MAX = 20;

const GAMES = {
  herd: { id: 'herd', hostIsPlayer: true },
  ransom: { id: 'ransom', hostIsPlayer: false },
};
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const CODE_LEN = 4;
const MAX_PLAYERS = 8;
const MIN_PLAYERS = 3;
const ANSWER_MAX = 40;
const DEFAULT_ANSWER_TIMER_SEC = 30;
const ANSWER_TIMER_MIN = 10;
const ANSWER_TIMER_MAX = 120;
const CHAT_MAX = 140;
const CHAT_KEEP = 80;

const BASE_PROMPTS = JSON.parse(
  fs.readFileSync(new URL('./herd-prompts.json', import.meta.url), 'utf8'),
);
const EXTRA_PROMPTS = JSON.parse(
  fs.readFileSync(new URL('./herd-prompts-extra.json', import.meta.url), 'utf8'),
);
const SPORT_EXTRAS = Array.isArray(EXTRA_PROMPTS.sports) ? EXTRA_PROMPTS.sports : [];
const FINANCE_EXTRAS = Array.isArray(EXTRA_PROMPTS.finance) ? EXTRA_PROMPTS.finance : [];
const NSFW_EXTRAS = Array.isArray(EXTRA_PROMPTS.nsfw) ? EXTRA_PROMPTS.nsfw : [];
const PROMPTS = [...BASE_PROMPTS, ...SPORT_EXTRAS, ...FINANCE_EXTRAS, ...NSFW_EXTRAS];
const SPORT_START = BASE_PROMPTS.length;
const FINANCE_START = SPORT_START + SPORT_EXTRAS.length;
const NSFW_START = FINANCE_START + FINANCE_EXTRAS.length;

let schemaReady = false;

function json(res, status, body) {
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  return res.status(status).json(body);
}

function randomCode() {
  let out = '';
  const bytes = crypto.randomBytes(CODE_LEN);
  for (let i = 0; i < CODE_LEN; i += 1) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function randomToken() {
  return crypto.randomBytes(24).toString('hex');
}

function normalizeCode(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, CODE_LEN);
}

function normalizeName(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

function normalizeAnswer(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, ANSWER_MAX);
}

function normalizeChat(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX);
}

function readBody(req) {
  if (req._gamesBodyCache) return req._gamesBodyCache;
  let body = {};
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    body = req.body;
  } else if (typeof req.body === 'string' && req.body.trim()) {
    try {
      body = JSON.parse(req.body);
    } catch {
      body = {};
    }
  }
  req._gamesBodyCache = body;
  return body;
}

function normalizeAction(value) {
  const action = String(value || '').trim();
  if (action === 'exit-test') return 'exitTest';
  return action;
}

function lateJoinRequestsFrom(game) {
  return Array.isArray(game?.lateJoinRequests) ? game.lateJoinRequests : [];
}

async function patchGameState(sql, room, patch) {
  const game = parseState(room) || {};
  const status = room.status === 'lobby' ? 'lobby' : (game.phase || room.status);
  await saveRoomState(sql, room.code, status, { ...game, ...patch });
}

function readQuery(req) {
  const q = { ...(req.query || {}) };
  try {
    const url = new URL(req.url || '', 'http://localhost');
    for (const [key, value] of url.searchParams.entries()) {
      if (q[key] == null) q[key] = value;
    }
  } catch {
    // ignore malformed URLs
  }
  return q;
}

function normalizeGameState(game) {
  if (!game || typeof game !== 'object') return game;
  if (game.pinkCowId != null && game.madCowId == null) game.madCowId = game.pinkCowId;
  if (game.reveal?.pinkCowId != null && game.reveal.madCowId == null) {
    game.reveal.madCowId = game.reveal.pinkCowId;
  }
  if (game.reveal?.newPinkCow != null && game.reveal.newMadCow == null) {
    game.reveal.newMadCow = game.reveal.newPinkCow;
  }
  if (game.pendingReveal?.roundPinkCowId != null && game.pendingReveal.roundMadCowId == null) {
    game.pendingReveal.roundMadCowId = game.pendingReveal.roundPinkCowId;
  }
  return game;
}

function parseState(room) {
  const raw = room?.game_state;
  if (!raw) return null;
  if (typeof raw === 'object') return normalizeGameState(raw);
  try {
    return normalizeGameState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function clampTargetScore(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return WIN_SCORE;
  return Math.min(TARGET_SCORE_MAX, Math.max(TARGET_SCORE_MIN, n));
}

function clampAnswerTimerSec(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_ANSWER_TIMER_SEC;
  return Math.min(ANSWER_TIMER_MAX, Math.max(ANSWER_TIMER_MIN, n));
}

function answerTimerSecFromOptions(options) {
  const n = Math.round(Number(options?.answerTimerSec) || 0);
  if (n <= 0) return 0;
  return clampAnswerTimerSec(n);
}

function parseAnswerTimerOption(body, prevOpts = {}) {
  if (body.answerTimerEnabled === false || body.answerTimerEnabled === 'false' || body.answerTimerEnabled === 0) {
    return 0;
  }
  if (
    body.answerTimerEnabled === true
    || body.answerTimerEnabled === 'true'
    || body.answerTimerEnabled === 1
  ) {
    return clampAnswerTimerSec(body.answerTimerSec ?? prevOpts.answerTimerSec ?? DEFAULT_ANSWER_TIMER_SEC);
  }
  if (body.answerTimerSec != null) {
    const n = Number(body.answerTimerSec);
    return n > 0 ? clampAnswerTimerSec(n) : 0;
  }
  return answerTimerSecFromOptions(prevOpts);
}

function mergeLobbyOptions(prevOpts, body, room) {
  if (room?.game_id === 'ransom') {
    return {
      ...(prevOpts || {}),
      writeSec: clampRansomWriteSec(body.writeSec ?? prevOpts?.writeSec ?? RANSOM_WRITE_SEC_DEFAULT),
    };
  }
  return {
    targetScore: clampTargetScore(body.targetScore ?? prevOpts?.targetScore ?? roomTargetScore(room)),
    answerTimerSec: parseAnswerTimerOption(body, prevOpts),
  };
}

function roomTargetScore(room) {
  const game = parseState(room);
  if (game?.options?.targetScore != null) return clampTargetScore(game.options.targetScore);
  return WIN_SCORE;
}

function targetScoreFromGame(game, room) {
  if (game?.options?.targetScore != null) return clampTargetScore(game.options.targetScore);
  return roomTargetScore(room);
}

async function ensureSchema(sql) {
  if (schemaReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS party_rooms (
      code        TEXT PRIMARY KEY,
      game_id     TEXT NOT NULL,
      host_token  TEXT NOT NULL,
      status      TEXT NOT NULL DEFAULT 'lobby',
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS game_state JSONB`;
  await sql`ALTER TABLE party_rooms ADD COLUMN IF NOT EXISTS stream_tokens JSONB NOT NULL DEFAULT '[]'::jsonb`;
  await sql`
    CREATE TABLE IF NOT EXISTS party_players (
      id           TEXT PRIMARY KEY,
      room_code    TEXT NOT NULL REFERENCES party_rooms(code) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      player_token TEXT NOT NULL,
      joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`ALTER TABLE party_players ADD COLUMN IF NOT EXISTS score INTEGER NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE party_players ADD COLUMN IF NOT EXISTS is_pink BOOLEAN NOT NULL DEFAULT false`;
  await sql`ALTER TABLE party_players ADD COLUMN IF NOT EXISTS cow_look JSONB NOT NULL DEFAULT '{"color":0,"hair":0,"glasses":0}'::jsonb`;
  await sql`ALTER TABLE party_players ADD COLUMN IF NOT EXISTS is_bot BOOLEAN NOT NULL DEFAULT false`;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_party_players_room
      ON party_players (room_code, joined_at)
  `;
  await sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_party_players_room_name
      ON party_players (room_code, lower(name))
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS party_answers (
      room_code    TEXT NOT NULL REFERENCES party_rooms(code) ON DELETE CASCADE,
      round_n      INTEGER NOT NULL,
      player_id    TEXT NOT NULL,
      answer       TEXT NOT NULL,
      submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (room_code, round_n, player_id)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS party_moos (
      id               BIGSERIAL PRIMARY KEY,
      room_code        TEXT NOT NULL REFERENCES party_rooms(code) ON DELETE CASCADE,
      target_player_id TEXT NOT NULL,
      from_player_id   TEXT NOT NULL,
      created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_party_moos_room
      ON party_moos (room_code, id)
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS party_banned_prompts (
      prompt_idx  INTEGER PRIMARY KEY,
      prompt      TEXT NOT NULL,
      banned_at   TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS party_chat (
      id          BIGSERIAL PRIMARY KEY,
      room_code   TEXT NOT NULL REFERENCES party_rooms(code) ON DELETE CASCADE,
      player_id   TEXT NOT NULL,
      name        TEXT NOT NULL,
      body        TEXT NOT NULL,
      created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_party_chat_room
      ON party_chat (room_code, id)
  `;
  schemaReady = true;
}

async function prune(sql) {
  await sql`
    DELETE FROM party_players
    WHERE last_seen_at < now() - interval '90 seconds'
      AND COALESCE(is_bot, false) = false
      AND room_code IN (SELECT code FROM party_rooms WHERE status = 'lobby')
  `;
  await sql`
    DELETE FROM party_rooms
    WHERE created_at < now() - interval '6 hours'
  `;
}

async function loadRoom(sql, code) {
  const rooms = await sql`
    SELECT code, game_id, host_token, status, game_state, stream_tokens, created_at, updated_at
    FROM party_rooms
    WHERE code = ${code}
    LIMIT 1
  `;
  return rooms[0] || null;
}

async function loadPlayers(sql, code) {
  return sql`
    SELECT id, name, joined_at, score, is_pink, cow_look, last_seen_at, is_bot
    FROM party_players
    WHERE room_code = ${code}
    ORDER BY joined_at ASC
  `;
}

async function loadAnswers(sql, code, roundN) {
  return sql`
    SELECT player_id, answer, submitted_at
    FROM party_answers
    WHERE room_code = ${code} AND round_n = ${roundN}
  `;
}

async function saveRoomState(sql, code, status, gameState) {
  let next = gameState;
  if (next && typeof next === 'object') {
    const room = await loadRoom(sql, code);
    const prev = parseState(room);
    if (prev?.testMode) {
      next = {
        ...next,
        testMode: true,
        botHost: Boolean(prev.botHost),
        botPlan: Object.prototype.hasOwnProperty.call(gameState, 'botPlan')
          ? gameState.botPlan
          : (prev.botPlan || null),
      };
    }
  }
  await sql`
    UPDATE party_rooms
    SET status = ${status},
        game_state = ${JSON.stringify(next)}::jsonb,
        updated_at = now()
    WHERE code = ${code}
  `;
}

async function loadBanned(sql) {
  const rows = await sql`SELECT prompt_idx, prompt FROM party_banned_prompts`;
  const idx = new Set();
  const text = new Set();
  for (const row of rows) {
    const stored = String(row.prompt || '').trim();
    if (stored) text.add(stored.toLowerCase());
    const promptIdx = Number(row.prompt_idx);
    if (
      Number.isInteger(promptIdx)
      && PROMPTS[promptIdx]
      && stored
      && PROMPTS[promptIdx].toLowerCase() === stored.toLowerCase()
    ) {
      idx.add(promptIdx);
    }
  }
  return { idx, text };
}

function isRatedPrompt(idx) {
  return /^most (underrated|overrated)\b/i.test(String(PROMPTS[idx] || ''));
}

const FOOD_PROMPT_RE = /\b(foods?|snacks?|meals?|dish(?:es)?|cuisine|restaurants?|steakhouse|lunch(?:es)?|dinner|breakfast|brunch|supper|leftovers?|appetizers?|desserts?|drinks?|eats?|eating|cook|cooking|taste|tasty|tastiest|flavou?rs?|toppings?|fillings?|pizza|burgers?|tacos?|nachos?|hot dogs?|sandwich(?:es)?|bagels?|toast|pancakes?|waffles?|oatmeal|yogurts?|ice cream|milkshakes?|sundaes?|cookies?|cakes?|pies?|doughnuts?|donuts?|muffins?|candy|candies|chocolate|chips?|popcorn|sodas?|juice|coffee|tea|cereal|soups?|salads?|pasta|cheese|breads?|fruits?|vegetables?|herbs?|spices?|condiments?|sauces?|wings?|barbecue|bbq|steaks?|ramen|sushi|burritos?|dumplings?|curry|noodles?|seafood|bacon|potatoes|potato|fries|fry|smoothie|boba|lemonade|guacamole|salsa|hummus|chili|stew|lasagna|spaghetti|pretzels?|crackers?|granola|pastry|pastries|bakery|croissant|biscuits?|cornbread|casserole|potluck|lunchbox|vending|gelato|latte|omelett?es?|syrup|honey|mayo|ketchup|mustard|relish|pickles?|olives?|mushrooms?|berr(?:y|ies)|melons?|citrus|nuts?|beans?|rice|nuggets?|kebab|gravy|dips?|butter|milk|cream|cocktail|beer|wine|espresso|cappuccino|mocha|cocoa|coke|cola|pepperoni|pumpkin spice|thanksgiving|cookout|picnic basket|drive-thru|fast food|street food|comfort food|side dish|school lunch|vending machine|gas station snack|movie theater candy|movie snack|eggs?|eggnog|sausages?|apples?|chicken|fish|pepper|gum|gummy|turkey|ham|pork|beef|lamb|onion|garlic|sugar|flour|dough|grill|baked?|chef|menu|combo|treats?|sweet|savory|spicy|oil|mint|caramel|shortbread|gingerbread|banana|cinnamon|vanilla|brownie|frosting|marshmallow|jelly|jam|trail mix|chowder|stuffing|vinegar|diner|parfait|protein bar|blondie|s.?mores?|pho|enchiladas?|fajitas?|quesadillas?|churros?|cannoli|avocado|ranch|pesto)\b/i;

function isFoodPrompt(idx) {
  const prompt = String(PROMPTS[idx] || '');
  if (/\bkitchen (tool|appliance)s?\b/i.test(prompt)) return false;
  if (/\bgoldfish\b/i.test(prompt)) return false;
  return FOOD_PROMPT_RE.test(prompt);
}

function isVagueMetaPrompt(idx) {
  const prompt = String(PROMPTS[idx] || '');
  if (/\b(season|month|day of the week|holiday|chore|job) everyone knows\b/i.test(prompt)) {
    return true;
  }
  if (/\b(season|month) from childhood\b/i.test(prompt)) return true;
  if (/^A classic season$/i.test(prompt)) return true;
  if (/^The most (famous|popular) season$/i.test(prompt)) return true;
  if (/^A popular season$/i.test(prompt)) return true;
  return false;
}

const SPORT_PROMPT_RE = /\b(sports?|nfl|nba|mlb|nhl|mls|olympic|soccer|football|basketball|baseball|hockey|tennis|golf|boxing|racing|quarterback|pitcher|goalie|super bowl|world series|world cup|premier league|touchdown|home run|slam dunk|athlete|stadium|ballpark|mascot|march madness|fantasy football)\b/i;
const FINANCE_PROMPT_RE = /\b(money|cash|dollars?|bank|loan|mortgage|invest(?:ment|ing)?|stocks?|crypto|bitcoin|tax(?:es)?|salary|paycheck|budget|credit card|interest|rent|wealth|rich|broke|wallet|financ(?:e|ial)|401k|ira|inflation|recession|allowance|lottery|subscription|venmo|raise|refund|tipping|tips?)\b/i;

function promptKind(idx) {
  if (idx >= NSFW_START) return 'nsfw';
  if (idx >= FINANCE_START) return 'finance';
  if (idx >= SPORT_START) return 'sport';
  if (isFoodPrompt(idx)) return 'food';
  const prompt = String(PROMPTS[idx] || '');
  if (SPORT_PROMPT_RE.test(prompt)) return 'sport';
  if (FINANCE_PROMPT_RE.test(prompt)) return 'finance';
  return 'general';
}

const PROMPT_BUCKETS = {
  food: [],
  sport: [],
  finance: [],
  nsfw: [],
  general: [],
};
for (let idx = 0; idx < PROMPTS.length; idx += 1) {
  PROMPT_BUCKETS[promptKind(idx)].push(idx);
}

function rollPromptKind() {
  const roll = crypto.randomInt(0, 100);
  if (roll < 15) return 'food';
  if (roll < 20) return 'sport';
  if (roll < 25) return 'finance';
  if (roll < 65) return 'nsfw';
  return 'general';
}

function pickFromBucket(bucket, blocked, wantRated, allowVague) {
  if (!bucket.length) return null;
  for (let i = 0; i < 80; i += 1) {
    const idx = bucket[crypto.randomInt(0, bucket.length)];
    if (blocked(idx)) continue;
    if (wantRated && !isRatedPrompt(idx)) continue;
    if (!allowVague && isVagueMetaPrompt(idx)) continue;
    return { idx, prompt: PROMPTS[idx] };
  }
  for (const idx of bucket) {
    if (blocked(idx)) continue;
    if (wantRated && !isRatedPrompt(idx)) continue;
    if (!allowVague && isVagueMetaPrompt(idx)) continue;
    return { idx, prompt: PROMPTS[idx] };
  }
  return null;
}

function pickPrompt(used, banned) {
  const bannedIdx = banned?.idx instanceof Set ? banned.idx : new Set(banned || []);
  const bannedText = banned?.text instanceof Set ? banned.text : new Set();
  const taken = new Set([...(used || []), ...bannedIdx]);
  const blocked = (idx) => taken.has(idx) || bannedText.has(String(PROMPTS[idx] || '').toLowerCase());
  const wantRated = crypto.randomInt(0, 100) < 8;
  const kind = rollPromptKind();
  const bucket = PROMPT_BUCKETS[kind] || PROMPT_BUCKETS.general;
  return (
    pickFromBucket(bucket, blocked, wantRated, false)
    || pickFromBucket(bucket, blocked, false, false)
    || pickFromBucket(bucket, blocked, false, true)
    || pickFromBucket(PROMPT_BUCKETS.general, blocked, false, true)
    || (() => {
      for (let idx = 0; idx < PROMPTS.length; idx += 1) {
        if (!blocked(idx)) return { idx, prompt: PROMPTS[idx] };
      }
      const idx = crypto.randomInt(0, PROMPTS.length);
      return { idx, prompt: PROMPTS[idx] };
    })()
  );
}

function publicHistory(history) {
  return (history || []).map((round) => ({
    round: round.round,
    prompt: round.prompt,
    skipped: Boolean(round.skipped),
    answers: round.answers || {},
    groups: round.groups || [],
    scorers: round.scorers || [],
    madCowId: round.madCowId || null,
    scores: round.scores || {},
  }));
}

function upsertHistory(history, entry) {
  const list = [...(history || [])];
  if (entry.skipped) {
    list.push(entry);
    return list;
  }
  const idx = list.findIndex((round) => !round.skipped && round.round === entry.round);
  if (idx >= 0) list[idx] = entry;
  else list.push(entry);
  return list;
}

function publicPlayers(players, extras = {}) {
  const answered = extras.answeredIds || new Set();
  const reveal = extras.reveal;
  const judgingAnswers = extras.judgingAnswers;
  const hostPlayerId = extras.hostPlayerId || null;
  return players.map((p) => ({
    id: p.id,
    name: p.name,
    score: Number(p.score || 0),
    madCow: Boolean(p.is_pink),
    isHost: Boolean(hostPlayerId && p.id === hostPlayerId),
    isBot: Boolean(p.is_bot),
    cowLook: extras.gameId === 'ransom' ? ransomLookFromRow(p) : cowLookFromRow(p),
    look: extras.gameId === 'ransom' ? ransomLookFromRow(p) : undefined,
    answered: answered.has(p.id),
    answer: reveal
      ? (reveal.answers?.[p.id] || '')
      : judgingAnswers
        ? (judgingAnswers[p.id] || '')
        : undefined,
  }));
}

function publicRoom(room, players, extras = {}) {
  const game = parseState(room);
  const phase = room.status === 'lobby' ? 'lobby' : (game?.phase || room.status);
  const payload = {
    code: room.code,
    gameId: room.game_id,
    status: room.status,
    phase,
    players: publicPlayers(players, {
      answeredIds: extras.answeredIds,
      hostPlayerId: extras.hostPlayerId || null,
      reveal: phase === 'reveal' || phase === 'finished' ? game?.reveal : null,
      judgingAnswers: phase === 'judging' ? extras.judgingAnswers : null,
      gameId: room.game_id,
    }),
    promptCount: PROMPTS.length,
    history: publicHistory(game?.history),
    disputed: Boolean(game?.disputed),
    holdReveal: Boolean(game?.holdReveal),
    disputedBy: game?.disputedBy || null,
    targetScore: targetScoreFromGame(game, room),
    testMode: Boolean(game?.testMode),
    botHost: Boolean(game?.botHost),
    hostIsPlayer: Boolean(extras.hostPlayerId),
    answerTimerSec: answerTimerSecFromOptions(game?.options),
    ...extras.public,
  };

  if (room.game_id === 'ransom') {
    Object.assign(payload, extras.ransom || {});
  }

  if (game && room.status !== 'lobby') {
    payload.round = game.round;
    payload.prompt = game.prompt;
    payload.madCowId = game.madCowId || null;
    payload.winnerId = game.winnerId || null;
    payload.revealStartedAt = game.revealStartedAt || null;
    payload.revealMs = game.revealMs || null;
    payload.skipNoticeId = Number(game.skipNoticeId) || 0;
    payload.answerEpoch = Number(game.answerEpoch) || 0;
    payload.answerDeadlineAt = game.answerDeadlineAt || null;
    payload.serverNow = Date.now();
    if (phase === 'reveal' || phase === 'finished') {
      payload.reveal = game.reveal || null;
    }
  }

  return payload;
}

async function answeredIdsFor(sql, room) {
  const game = parseState(room);
  if (!game?.round) return new Set();
  const rows = await loadAnswers(sql, room.code, game.round);
  return new Set(rows.map((row) => row.player_id));
}

function streamTokensFrom(room) {
  const raw = room?.stream_tokens;
  if (Array.isArray(raw)) return raw.map((token) => String(token || '')).filter(Boolean);
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map((token) => String(token || '')).filter(Boolean) : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function identify(sql, room, token) {
  if (!token) return { role: 'guest', you: null, player: null };
  if (token === room.host_token) {
    const hostPlayers = await sql`
      SELECT id, name, score, is_pink
      FROM party_players
      WHERE room_code = ${room.code} AND player_token = ${token}
      LIMIT 1
    `;
    const you = hostPlayers[0]
      ? { id: hostPlayers[0].id, name: hostPlayers[0].name }
      : null;
    return { role: 'host', you, player: hostPlayers[0] || null, streamHost: false };
  }
  if (streamTokensFrom(room).includes(token)) {
    return { role: 'host', you: null, player: null, streamHost: true };
  }
  const rows = await sql`
    SELECT id, name, score, is_pink
    FROM party_players
    WHERE room_code = ${room.code} AND player_token = ${token}
    LIMIT 1
  `;
  if (!rows[0]) return { role: 'guest', you: null, player: null };
  return {
    role: 'player',
    you: { id: rows[0].id, name: rows[0].name },
    player: rows[0],
  };
}

async function heartbeat(sql, playerId) {
  if (!playerId) return;
  await sql`
    UPDATE party_players
    SET last_seen_at = now()
    WHERE id = ${playerId}
  `;
}

async function startRound(sql, room, players, prevState) {
  const used = [...(prevState?.usedPrompts || [])];
  const banned = await loadBanned(sql);
  const picked = pickPrompt(used, banned);
  used.push(picked.idx);
  const options = prevState?.options || { targetScore: roomTargetScore(room) };
  const timerSec = answerTimerSecFromOptions(options);
  const gameState = {
    round: (prevState?.round || 0) + 1,
    prompt: picked.prompt,
    promptIdx: picked.idx,
    usedPrompts: used,
    history: prevState?.history || [],
    phase: 'answering',
    madCowId: prevState?.madCowId || null,
    winnerId: null,
    reveal: null,
    revealStartedAt: null,
    revealMs: revealDurationMs(players.length),
    disputed: false,
    holdReveal: false,
    disputedBy: null,
    vetoIds: [],
    options: {
      targetScore: clampTargetScore(options.targetScore),
      answerTimerSec: timerSec,
    },
    answerDeadlineAt: timerSec > 0
      ? new Date(Date.now() + timerSec * 1000).toISOString()
      : null,
    botPlan: null,
    answerEpoch: Number(prevState?.answerEpoch || 0) + 1,
  };
  await saveRoomState(sql, room.code, 'answering', gameState);
  return gameState;
}

async function claimStatus(sql, code, fromStatus, toStatus) {
  const claimed = await sql`
    UPDATE party_rooms
    SET status = ${toStatus},
        updated_at = now()
    WHERE code = ${code} AND status = ${fromStatus}
    RETURNING code
  `;
  return claimed.length > 0;
}

async function advanceFromReveal(sql, room, players) {
  const game = parseState(room);
  if (!game || room.status !== 'reveal' || game.phase !== 'reveal') {
    return { error: 'Not showing results right now', status: 409 };
  }

  if (game.winnerId) {
    if (!(await claimStatus(sql, room.code, 'reveal', 'finished'))) {
      return { room: await loadRoom(sql, room.code) };
    }
    const next = { ...game, phase: 'finished' };
    await saveRoomState(sql, room.code, 'finished', next);
    return { room: await loadRoom(sql, room.code) };
  }

  if (!(await claimStatus(sql, room.code, 'reveal', 'answering'))) {
    return { room: await loadRoom(sql, room.code) };
  }
  await startRound(sql, room, players, game);
  return { room: await loadRoom(sql, room.code) };
}

async function finishRevealIfDue(sql, room, players) {
  const game = parseState(room);
  if (!game || room.status !== 'reveal' || game.phase !== 'reveal' || !game.revealStartedAt) {
    return room;
  }
  if (game.holdReveal || game.disputed) return room;
  const started = Date.parse(game.revealStartedAt);
  const reveal = game.reveal || {};
  const expected = revealDurationMs(players.length, {
    newMadCow: Boolean(reveal.newMadCow),
    winnerId: game.winnerId || reveal.winnerId || null,
  });
  if (!Number.isFinite(started) || Date.now() < started + expected) return room;

  const result = await advanceFromReveal(sql, room, players);
  return result.room || room;
}

async function replaceStalePrompt(sql, room) {
  const game = parseState(room);
  if (!game || (game.phase !== 'answering' && game.phase !== 'judging')) return room;
  if (PROMPTS.includes(game.prompt)) return room;

  const used = [...(game.usedPrompts || [])];
  const banned = await loadBanned(sql);
  const picked = pickPrompt(used, banned);
  used.push(picked.idx);

  await sql`DELETE FROM party_answers WHERE room_code = ${room.code} AND round_n = ${game.round}`;
  await sql`DELETE FROM party_moos WHERE room_code = ${room.code}`;
  await saveRoomState(sql, room.code, 'answering', {
    ...game,
    prompt: picked.prompt,
    promptIdx: picked.idx,
    usedPrompts: used,
    phase: 'answering',
    reveal: null,
    revealStartedAt: null,
    disputed: false,
    holdReveal: false,
    disputedBy: null,
    answerEpoch: Number(game.answerEpoch || 0) + 1,
    botPlan: null,
    vetoIds: [],
  });
  return loadRoom(sql, room.code);
}

const JUDGE_RETRY_MS = 12_000;

async function finalizeJudgedRound(sql, room, game, players, answerRows, judged, scored, nextPlayers) {
  await saveRoomState(sql, room.code, 'judging', {
    ...game,
    phase: 'judging',
    scoredRound: game.round,
    judgingSince: null,
    pendingReveal: {
      groupIds: scored.groups,
      scorers: scored.scorers,
      roundMadCowId: scored.madCowId,
      judgedBy: judged.judgedBy,
      scores: Object.fromEntries(nextPlayers.map((p) => [p.id, p.score])),
    },
  });

  for (const player of nextPlayers) {
    await sql`
      UPDATE party_players
      SET score = ${player.score}
      WHERE id = ${player.id}
    `;
  }

  let madCowId = game.madCowId || null;
  if (scored.madCowId) madCowId = scored.madCowId;

  await sql`
    UPDATE party_players
    SET is_pink = (id = ${madCowId || ''})
    WHERE room_code = ${room.code}
  `;

  const goal = targetScoreFromGame(game, room);
  const prevRows = players.map((player) => ({
    id: player.id,
    score: Number(player.score || 0),
  }));
  const baseOrder = game.goalReachedOrder?.length
    ? game.goalReachedOrder
    : goalReachedOrderFromHistory(
      players.map((player) => player.id),
      game.history,
      madCowId,
      goal,
    );
  const goalReachedOrder = appendGoalReachedOrder(
    prevRows,
    nextPlayers,
    madCowId,
    goal,
    baseOrder,
    scored.scorers,
  );
  const winner = findWinner(nextPlayers, madCowId, goal, goalReachedOrder);
  const answersById = Object.fromEntries(answerRows.map((row) => [row.playerId, row.answer]));
  const reveal = {
    prompt: game.prompt,
    judgedBy: judged.judgedBy,
    groups: scored.groups.map((memberIds) => ({
      memberIds,
      answers: memberIds.map((id) => answersById[id]),
      scored: scored.scorers.includes(memberIds[0]),
    })),
    scorers: scored.scorers,
    madCowId,
    newMadCow: Boolean(scored.madCowId),
    answers: answersById,
    scores: Object.fromEntries(nextPlayers.map((p) => [p.id, p.score])),
    winnerId: winner?.id || null,
  };

  const history = upsertHistory(game.history, {
    round: game.round,
    prompt: game.prompt,
    promptIdx: game.promptIdx,
    skipped: false,
    answers: answersById,
    groups: reveal.groups,
    scorers: scored.scorers,
    roundMadCowId: scored.madCowId,
    madCowId,
    scores: reveal.scores,
  });

  const nextState = {
    round: game.round,
    prompt: game.prompt,
    promptIdx: game.promptIdx,
    usedPrompts: game.usedPrompts || [],
    history,
    phase: 'reveal',
    madCowId,
    winnerId: winner?.id || null,
    reveal,
    revealStartedAt: new Date().toISOString(),
    revealMs: revealDurationMs(players.length, {
      newMadCow: Boolean(scored.madCowId),
      winnerId: winner?.id || null,
    }),
    disputed: false,
    holdReveal: false,
    disputedBy: null,
    judgingSince: null,
    pendingReveal: null,
    scoredRound: game.round,
    goalReachedOrder,
  };
  await saveRoomState(sql, room.code, 'reveal', nextState);
  return loadRoom(sql, room.code);
}

async function upsertRoundAnswer(sql, code, game, playerId, answer) {
  const epoch = Number(game.answerEpoch || 0);
  const text = normalizeAnswer(answer);
  if (!text) return false;
  const inserted = await sql`
    INSERT INTO party_answers (room_code, round_n, player_id, answer)
    SELECT ${code}, ${game.round}, ${playerId}, ${text}
    WHERE EXISTS (
      SELECT 1 FROM party_rooms
      WHERE code = ${code}
        AND COALESCE((game_state->>'answerEpoch')::int, 0) = ${epoch}
        AND game_state->>'phase' = 'answering'
        AND (game_state->>'round')::int = ${game.round}
    )
    ON CONFLICT (room_code, round_n, player_id)
    DO UPDATE SET answer = EXCLUDED.answer, submitted_at = now()
    WHERE EXISTS (
      SELECT 1 FROM party_rooms
      WHERE code = ${code}
        AND COALESCE((game_state->>'answerEpoch')::int, 0) = ${epoch}
    )
    RETURNING player_id
  `;
  return inserted.length > 0;
}

async function autofillAnswersAtDeadline(sql, room, players) {
  const game = parseState(room);
  if (!game || game.phase !== 'answering') return room;

  const timerSec = answerTimerSecFromOptions(game.options);
  if (timerSec <= 0) return room;

  const deadline = Date.parse(game.answerDeadlineAt || '');
  if (!Number.isFinite(deadline) || Date.now() < deadline) return room;

  const answers = await loadAnswers(sql, room.code, game.round);
  const answered = new Set(answers.map((row) => row.player_id));
  for (const player of players) {
    if (answered.has(player.id)) continue;
    await upsertRoundAnswer(sql, room.code, game, player.id, HERD_NO_ANSWER);
  }
  return loadRoom(sql, room.code);
}

async function judgeIfReady(sql, room, players) {
  let game = parseState(room);
  if (!game || (game.phase !== 'answering' && game.phase !== 'judging')) return room;

  const answers = await loadAnswers(sql, room.code, game.round);
  if (answers.length < players.length) return room;

  const alreadyScored = game.scoredRound === game.round && game.pendingReveal;

  if (game.phase === 'answering') {
    const claimed = await sql`
      UPDATE party_rooms
      SET status = 'judging',
          updated_at = now()
      WHERE code = ${room.code} AND status = 'answering'
      RETURNING code
    `;
    if (!claimed.length) return loadRoom(sql, room.code);
    game = {
      ...game,
      phase: 'judging',
      judgingSince: new Date().toISOString(),
    };
    await saveRoomState(sql, room.code, 'judging', game);
  } else if (game.phase === 'judging' && !alreadyScored) {
    const since = game.judgingSince ? Date.parse(game.judgingSince) : 0;
    if (Number.isFinite(since) && Date.now() - since < JUDGE_RETRY_MS) return room;
    game = { ...game, judgingSince: new Date().toISOString() };
    await saveRoomState(sql, room.code, 'judging', game);
  }

  const answerRows = players.map((player) => {
    const found = answers.find((row) => row.player_id === player.id);
    return { playerId: player.id, answer: found?.answer || '' };
  });

  const judged = alreadyScored
    ? { groups: game.pendingReveal.groupIds, judgedBy: game.pendingReveal.judgedBy }
    : await judgeAnswers(game.prompt, answerRows);
  const latestRoom = await loadRoom(sql, room.code);
  const latestGame = parseState(latestRoom);
  if (!latestGame || latestGame.round !== game.round || latestGame.prompt !== game.prompt) {
    return latestRoom || room;
  }
  game = latestGame;
  const scored = alreadyScored
    ? {
        groups: game.pendingReveal.groupIds,
        scorers: game.pendingReveal.scorers,
        madCowId: game.pendingReveal.roundMadCowId,
      }
    : scoreRound(players.map((p) => p.id), judged.groups);
  const nextPlayers = alreadyScored
    ? players.map((p) => ({
        id: p.id,
        score: Number(game.pendingReveal.scores?.[p.id] ?? p.score ?? 0),
      }))
    : applyScores(
        players.map((p) => ({ id: p.id, score: Number(p.score || 0) })),
        scored.scorers,
      );

  return finalizeJudgedRound(sql, room, game, players, answerRows, judged, scored, nextPlayers);
}

async function herdAdminUser(req) {
  const session = await getSessionUser(req);
  if (!session?.userId) return null;
  const profile = await getAppProfile(session.userId);
  const handle = profile?.sleeper_username
    ? String(profile.sleeper_username).toLowerCase()
    : null;
  if (!handle || !ADMIN_SLEEPER_USERNAMES.includes(handle)) return null;
  return { ...session, sleeperUsername: handle };
}

async function loadBots(sql, code) {
  return sql`
    SELECT id, name, player_token, is_bot
    FROM party_players
    WHERE room_code = ${code} AND COALESCE(is_bot, false) = true
    ORDER BY joined_at ASC
  `;
}

async function heartbeatBots(sql, code) {
  await sql`
    UPDATE party_players
    SET last_seen_at = now()
    WHERE room_code = ${code} AND COALESCE(is_bot, false) = true
  `;
}

async function insertBotAnswer(sql, code, roundN, playerId, answer) {
  const text = String(answer || '').replace(/\s+/g, ' ').trim().slice(0, ANSWER_MAX);
  if (!text) return;
  await sql`
    INSERT INTO party_answers (room_code, round_n, player_id, answer)
    VALUES (${code}, ${roundN}, ${playerId}, ${text})
    ON CONFLICT (room_code, round_n, player_id)
    DO UPDATE SET answer = EXCLUDED.answer, submitted_at = now()
  `;
}

function planDueAt(botIds, now) {
  const dueAt = {};
  botIds.forEach((id, i) => {
    dueAt[id] = now + 1600 + (i * 1300) + crypto.randomInt(0, 700);
  });
  return dueAt;
}

async function ensureBotPlan(sql, room, game, bots) {
  if (game?.botPlan?.round === game.round && game.botPlan.answers) return game.botPlan;
  const generating = game?.botPlan?.generating && game.botPlan.round === game.round;
  const started = Number(game?.botPlan?.startedAt) || 0;
  if (generating && Date.now() - started < 8000) return game.botPlan;

  const startedAt = Date.now();
  await saveRoomState(sql, room.code, room.status, {
    ...game,
    botPlan: { round: game.round, generating: true, startedAt },
  });

  const answersList = await generateBotAnswers(game.prompt, bots.length);
  const answers = {};
  bots.forEach((bot, i) => {
    answers[bot.id] = answersList[i] || answersList[0] || 'Moo';
  });
  const leaveHumanLast = crypto.randomInt(0, 2) === 0;
  const lastBotId = leaveHumanLast || !bots.length
    ? null
    : bots[crypto.randomInt(0, bots.length)].id;
  const botPlan = {
    round: game.round,
    generating: false,
    startedAt,
    answers,
    dueAt: planDueAt(bots.map((bot) => bot.id), Date.now()),
    lastBotId,
    chatted: false,
    vetoed: false,
    disputed: false,
    mooed: false,
    willChat: crypto.randomInt(0, 100) < 55,
    willVeto: crypto.randomInt(0, 100) < 35,
    willDispute: crypto.randomInt(0, 100) < 30,
  };
  const latest = parseState(await loadRoom(sql, room.code)) || game;
  if (latest.round !== game.round || latest.prompt !== game.prompt) return latest.botPlan || botPlan;
  await saveRoomState(sql, room.code, room.status === 'lobby' ? 'lobby' : latest.phase, {
    ...latest,
    botPlan,
  });
  return botPlan;
}

async function tickTestBots(sql, room, players) {
  const game = parseState(room);
  if (!game?.testMode) return room;

  await heartbeatBots(sql, room.code);
  const bots = await loadBots(sql, room.code);
  if (!bots.length) return room;

  const hostId = await hostPlayerIdFor(sql, room);
  const botHost = Boolean(game.botHost);
  const now = Date.now();

  if (room.status === 'lobby' && botHost && players.length >= MIN_PLAYERS) {
    const created = room.created_at instanceof Date
      ? room.created_at.getTime()
      : Date.parse(room.created_at);
    if (!Number.isFinite(created) || now >= created + 1800) {
      if (await claimStatus(sql, room.code, 'lobby', 'answering')) {
        await startRound(sql, room, players, {
          round: 0,
          usedPrompts: [],
          madCowId: null,
          options: { targetScore: roomTargetScore(room) },
          testMode: true,
          botHost: true,
        });
      }
    }
    return loadRoom(sql, room.code);
  }

  if (game.phase === 'answering') {
    const plan = await ensureBotPlan(sql, room, game, bots);
    const latestRoom = await loadRoom(sql, room.code);
    const latestGame = parseState(latestRoom);
    if (!latestGame || latestGame.phase !== 'answering' || latestGame.round !== game.round) {
      return latestRoom || room;
    }

    const answered = await answeredIdsFor(sql, latestRoom);
    const humansWaiting = players.filter((p) => !p.is_bot && !answered.has(p.id));
    for (const bot of bots) {
      if (answered.has(bot.id)) continue;
      const due = Number(plan?.dueAt?.[bot.id]) || 0;
      const isLastBot = plan?.lastBotId === bot.id;
      if (isLastBot && humansWaiting.length) continue;
      if (isLastBot && !humansWaiting.length && now < due + 3500) continue;
      if (!isLastBot && now < due) continue;
      await insertBotAnswer(sql, room.code, latestGame.round, bot.id, plan?.answers?.[bot.id]);
      answered.add(bot.id);
    }

    const waiting = players.filter((p) => !answered.has(p.id));
    if (waiting.length === 1 && !plan?.mooed) {
      const target = waiting[0];
      for (const bot of bots) {
        if (bot.id === target.id) continue;
        await sql`
          INSERT INTO party_moos (room_code, target_player_id, from_player_id)
          VALUES (${room.code}, ${target.id}, ${bot.id})
        `;
      }
      await saveRoomState(sql, room.code, 'answering', {
        ...latestGame,
        botPlan: { ...plan, mooed: true },
      });
    }

    if (plan?.willChat && !plan.chatted && now >= (Number(plan.startedAt) || 0) + 2200) {
      const speaker = bots[crypto.randomInt(0, bots.length)];
      await sql`
        INSERT INTO party_chat (room_code, player_id, name, body)
        VALUES (${room.code}, ${speaker.id}, ${speaker.name}, ${randomBotChat()})
      `;
      const afterChat = parseState(await loadRoom(sql, room.code)) || latestGame;
      await saveRoomState(sql, room.code, 'answering', {
        ...afterChat,
        botPlan: { ...(afterChat.botPlan || plan), chatted: true },
      });
    }

    const vetoGame = parseState(await loadRoom(sql, room.code)) || latestGame;
    const vetoPlan = vetoGame.botPlan || plan;
    if (
      !botHost
      && vetoPlan?.willVeto
      && !vetoPlan.vetoed
      && now >= (Number(vetoPlan.startedAt) || 0) + 4000
    ) {
      const voter = bots.find((bot) => bot.id !== hostId);
      if (voter) {
        const vetoIds = [...(vetoGame.vetoIds || [])];
        if (!vetoIds.includes(voter.id)) vetoIds.push(voter.id);
        await saveRoomState(sql, room.code, 'answering', {
          ...vetoGame,
          vetoIds,
          botPlan: { ...vetoPlan, vetoed: true, vetoAt: now },
        });
      }
    }

    if (botHost && Array.isArray(vetoGame.vetoIds) && vetoGame.vetoIds.length) {
      const vetoAt = Number(vetoPlan?.vetoAt) || now;
      if (!vetoPlan?.vetoAt) {
        await saveRoomState(sql, room.code, 'answering', {
          ...vetoGame,
          botPlan: { ...vetoPlan, vetoAt: now },
        });
      } else if (now >= vetoAt + 2800) {
        const keep = crypto.randomInt(0, 100) < 70;
        if (keep) {
          await saveRoomState(sql, room.code, 'answering', { ...vetoGame, vetoIds: [] });
        } else {
          await skipToNewPrompt(sql, room.code, { ...vetoGame, vetoIds: [] });
        }
      }
    }

    return loadRoom(sql, room.code);
  }

  if (game.phase === 'reveal') {
    const plan = game.botPlan || {};
    const started = Date.parse(game.revealStartedAt);
    if (
      !botHost
      && plan.willDispute
      && !plan.disputed
      && !game.disputed
      && Number.isFinite(started)
      && now >= started + 7000
    ) {
      const speaker = bots.find((bot) => bot.id !== hostId) || bots[0];
      await saveRoomState(sql, room.code, 'reveal', {
        ...game,
        disputed: true,
        holdReveal: true,
        disputedBy: speaker.name,
        botPlan: { ...plan, disputed: true },
      });
      return loadRoom(sql, room.code);
    }

    if (botHost && (game.disputed || game.holdReveal) && Number.isFinite(started) && now >= started + 9000) {
      await saveRoomState(sql, room.code, 'reveal', {
        ...game,
        disputed: false,
        holdReveal: false,
        disputedBy: null,
        revealStartedAt: new Date().toISOString(),
      });
    }
    return loadRoom(sql, room.code);
  }

  if (room.status === 'finished' && botHost) {
    const updated = room.updated_at instanceof Date
      ? room.updated_at.getTime()
      : Date.parse(room.updated_at);
    if (!Number.isFinite(updated) || now >= updated + 6500) {
      await resetToLobby(sql, room.code);
    }
    return loadRoom(sql, room.code);
  }

  return room;
}

async function resolveWinnerIfPastGoal(sql, room, players) {
  const game = parseState(room);
  if (!game || game.winnerId || room.status === 'lobby' || room.status === 'finished') {
    return room;
  }

  const madCowId = game.madCowId || null;
  const goal = targetScoreFromGame(game, room);
  const order = goalReachedOrderFromHistory(players.map((p) => p.id), game.history, madCowId, goal);
  const winner = findWinner(
    players.map((p) => ({ id: p.id, score: Number(p.score || 0) })),
    madCowId,
    goal,
    order,
  );
  if (!winner) return room;

  const next = {
    ...game,
    winnerId: winner.id,
    goalReachedOrder: order,
    phase: 'reveal',
    reveal: {
      ...(game.reveal || {}),
      prompt: game.prompt,
      winnerId: winner.id,
      scores: Object.fromEntries(players.map((p) => [p.id, Number(p.score || 0)])),
    },
    revealStartedAt: game.revealStartedAt || new Date().toISOString(),
    revealMs: revealDurationMs(players.length, { winnerId: winner.id }),
  };
  await saveRoomState(sql, room.code, 'reveal', next);
  return loadRoom(sql, room.code);
}

async function snapshot(sql, room, token, afterMoo) {
  let current = room;
  let players = await loadPlayers(sql, current.code);
  if (current.game_id === 'herd') {
    current = await replaceStalePrompt(sql, current);
    players = await loadPlayers(sql, current.code);
    try {
      current = await tickTestBots(sql, current, players) || current;
    } catch (e) {
      console.error('Herd test bots error:', e?.message || e);
    }
    players = await loadPlayers(sql, current.code);
    current = await autofillAnswersAtDeadline(sql, current, players);
    players = await loadPlayers(sql, current.code);
    current = await judgeIfReady(sql, current, players);
    players = await loadPlayers(sql, current.code);
    current = await finishRevealIfDue(sql, current, players);
    players = await loadPlayers(sql, current.code);
    try {
      current = await tickTestBots(sql, current, players) || current;
    } catch (e) {
      console.error('Herd test bots error:', e?.message || e);
    }
    players = await loadPlayers(sql, current.code);

    current = await resolveWinnerIfPastGoal(sql, current, players);
    players = await loadPlayers(sql, current.code);
    current = await finishRevealIfDue(sql, current, players);
    players = await loadPlayers(sql, current.code);
  }

  if (current.game_id === 'ransom') {
    current = await tickRansomRoom(sql, current, players);
    players = await loadPlayers(sql, current.code);
  }

  const ident = await identify(sql, current, token);
  await heartbeat(sql, ident.player?.id);
  if (ident.role === 'host' && current.status !== 'judging') {
    await sql`UPDATE party_rooms SET updated_at = now() WHERE code = ${current.code}`;
  }

  const game = parseState(current);
  const answerRows = game?.round ? await loadAnswers(sql, current.code, game.round) : [];
  const answeredIds = new Set(answerRows.map((row) => row.player_id));
  const phase = current.status === 'lobby' ? 'lobby' : (game?.phase || current.status);
  let judgingAnswers = null;
  if (phase === 'judging' && game?.round) {
    const rows = await loadAnswers(sql, current.code, game.round);
    judgingAnswers = Object.fromEntries(rows.map((row) => [row.player_id, row.answer]));
  }
  const moos = ident.role !== 'guest'
    ? await sql`
        SELECT id, from_player_id, target_player_id, created_at
        FROM party_moos
        WHERE room_code = ${current.code}
          AND id > ${Number(afterMoo) || 0}
        ORDER BY id ASC
        LIMIT 20
      `
    : [];

  const chat = ident.player
    ? await sql`
        SELECT id, player_id, name, body
        FROM party_chat
        WHERE room_code = ${current.code}
        ORDER BY id DESC
        LIMIT ${CHAT_KEEP}
      `
    : [];

  const hostRows = await sql`
    SELECT id FROM party_players
    WHERE room_code = ${current.code} AND player_token = ${current.host_token}
    LIMIT 1
  `;
  const hostPlayerId = hostRows[0]?.id || null;
  const vetoIds = game?.phase === 'answering' && Array.isArray(game.vetoIds) ? game.vetoIds : [];
  const vetoed = game?.phase === 'answering'
    && Boolean(ident.player && vetoIds.includes(ident.player.id));

  return {
    room: publicRoom(current, players, {
      answeredIds,
      judgingAnswers,
      hostPlayerId,
      public: {
        role: ident.role,
        streamHost: Boolean(ident.streamHost),
        you: ident.you
          ? {
            ...ident.you,
            answer: phase === 'answering'
              ? (answerRows.find((row) => row.player_id === ident.you.id)?.answer || '')
              : undefined,
          }
          : null,
        vetoed,
        vetoCount: ident.role === 'host' ? vetoIds.length : 0,
        lateJoinRequests: ident.role === 'host'
          ? lateJoinRequestsFrom(game).map((row) => ({
            id: row.id,
            name: row.name,
            cowLook: cowLookFromRow({ cow_look: row.cowLook }),
          }))
          : [],
        moos: moos.map((row) => ({
          id: Number(row.id),
          fromPlayerId: row.from_player_id,
          targetPlayerId: row.target_player_id,
        })),
        chat: chat.slice().reverse().map((row) => ({
          id: Number(row.id),
          playerId: row.player_id,
          name: row.name,
          body: row.body,
        })),
      },
      ransom: current.game_id === 'ransom'
        ? publicRansomView(game, ident, players)
        : null,
    }),
  };
}

async function handleCreate(req, res, sql) {
  const body = readBody(req);
  const gameId = String(body.gameId || 'herd');
  const game = GAMES[gameId];
  if (!game) return json(res, 400, { error: 'Unknown game' });

  const hostName = normalizeName(body.name);
  const playFromThisDevice = body.playFromThisDevice === true
    || body.playFromThisDevice === 'true'
    || body.playFromThisDevice === 1;
  const hostPlays = Boolean(game.hostIsPlayer || playFromThisDevice);
  if (hostPlays && hostName.length < 1) {
    return json(res, 400, { error: 'Pick a name' });
  }

  await prune(sql);

  let code = '';
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = randomCode();
    const existing = await loadRoom(sql, candidate);
    if (!existing) {
      code = candidate;
      break;
    }
  }
  if (!code) return json(res, 503, { error: 'Could not open a room. Try again.' });

  const hostToken = randomToken();
  await sql`
    INSERT INTO party_rooms (code, game_id, host_token, status)
    VALUES (${code}, ${gameId}, ${hostToken}, 'lobby')
  `;

  if (hostPlays) {
    const id = crypto.randomUUID();
    const cowLook = gameId === 'ransom' ? ransomLookFromBody(body) : cowLookFromBody(body);
    await sql`
      INSERT INTO party_players (id, room_code, name, player_token, cow_look)
      VALUES (${id}, ${code}, ${hostName}, ${hostToken}, ${JSON.stringify(cowLook)}::jsonb)
    `;
  }

  const targetScore = clampTargetScore(body.targetScore);
  await saveRoomState(sql, code, 'lobby', {
    hostPlays,
    options: gameId === 'ransom'
      ? { writeSec: RANSOM_WRITE_SEC_DEFAULT }
      : { targetScore, answerTimerSec: 0 },
  });

  const room = await loadRoom(sql, code);
  const snap = await snapshot(sql, room, hostToken, 0);
  return json(res, 200, { ...snap, hostToken });
}

async function handleJoin(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const name = normalizeName(body.name);
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });
  if (name.length < 1) return json(res, 400, { error: 'Pick a name' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });
  if (room.status !== 'lobby') return json(res, 409, { error: 'That game already started' });

  const players = await loadPlayers(sql, code);
  if (players.length >= MAX_PLAYERS) return json(res, 409, { error: 'This room is full' });

  const taken = players.some((p) => p.name.toLowerCase() === name.toLowerCase());
  if (taken) return json(res, 409, { error: 'That name is already in this room' });

  const id = crypto.randomUUID();
  const playerToken = randomToken();
  const cowLook = room.game_id === 'ransom' ? ransomLookFromBody(body) : cowLookFromBody(body);
  try {
    await sql`
      INSERT INTO party_players (id, room_code, name, player_token, cow_look)
      VALUES (${id}, ${code}, ${name}, ${playerToken}, ${JSON.stringify(cowLook)}::jsonb)
    `;
  } catch (e) {
    const msg = String(e?.message || '');
    if (/unique|duplicate/i.test(msg)) {
      return json(res, 409, { error: 'That name is already in this room' });
    }
    throw e;
  }

  const nextRoom = await loadRoom(sql, code);
  const snap = await snapshot(sql, nextRoom, playerToken, 0);
  return json(res, 200, { ...snap, playerToken, playerId: id });
}

async function handleStreamHost(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });
  if (room.game_id !== 'ransom') return json(res, 400, { error: 'Stream TV Host is only for Ransom' });

  const tokens = streamTokensFrom(room);
  if (tokens.length >= 6) return json(res, 409, { error: 'Too many TV streams already' });
  const streamToken = randomToken();
  tokens.push(streamToken);
  await sql`
    UPDATE party_rooms
    SET stream_tokens = ${JSON.stringify(tokens)}::jsonb, updated_at = now()
    WHERE code = ${code}
  `;
  const nextRoom = await loadRoom(sql, code);
  const snap = await snapshot(sql, nextRoom, streamToken, 0);
  return json(res, 200, { ...snap, hostToken: streamToken, streamHost: true });
}

async function applyRansomDelta(sql, players, delta) {
  if (!delta) return;
  for (const player of players) {
    const add = Number(delta[player.id] || 0);
    if (!add) continue;
    await sql`
      UPDATE party_players
      SET score = ${Number(player.score || 0) + add}
      WHERE id = ${player.id}
    `;
  }
}

async function fillRansomIntro(sql, code, game) {
  if (!game || game.phase !== 'intro' || game.introReady) return game;
  const introText = await generateRansomIntro({ writeSec: ransomWriteSec(game) });
  const latestRoom = await loadRoom(sql, code);
  const latest = parseState(latestRoom);
  if (!latest || latest.phase !== 'intro' || latest.introReady) return latest;
  const next = setRansomIntroText(latest, introText || fallbackRansomIntro(ransomWriteSec(latest)));
  await saveRoomState(sql, code, 'intro', next);
  return next;
}

async function beginRansomIntro(sql, code, prev) {
  await saveRoomState(sql, code, 'intro', startRansomIntro(prev, ''));
  const room = await loadRoom(sql, code);
  await fillRansomIntro(sql, code, parseState(room));
}

const ransomScoreboardFills = new Set();
const ransomVoteHurryFills = new Set();
const ransomWriteHurryFills = new Set();

async function fillRansomVoteHurry(sql, code, game, players) {
  if (!ransomVoteHurryDue(game, players)) return game;
  const match = game.matchups?.[game.voteIndex];
  if (!match?.id) return game;
  const fillKey = `${code}:${match.id}`;
  if (ransomVoteHurryFills.has(fillKey)) return game;
  ransomVoteHurryFills.add(fillKey);
  try {
    const waiting = ransomWaitingVoters(game, players);
    const hurryText = await generateRansomVoteHurry({ waitingNames: waiting })
      || fallbackRansomVoteHurry(waiting);
    const latestRoom = await loadRoom(sql, code);
    const latest = parseState(latestRoom);
    if (!latest || latest.phase !== 'voting' || !latest.voteOpen) return latest;
    const latestMatch = latest.matchups?.[latest.voteIndex];
    if (!latestMatch || latestMatch.id !== match.id) return latest;
    if (latest.voteHurryReady && latest.voteHurryKey === match.id) return latest;
    const stillWaiting = ransomWaitingVoters(latest, players);
    if (!stillWaiting.length) return latest;
    const next = setRansomVoteHurry(
      latest,
      hurryText || fallbackRansomVoteHurry(stillWaiting),
      match.id,
    );
    await saveRoomState(sql, code, 'voting', next);
    return next;
  } finally {
    ransomVoteHurryFills.delete(fillKey);
  }
}

async function fillRansomWriteHurry(sql, code, game, players) {
  if (!ransomWriteHurryDue(game, players)) return game;
  const roundKey = String(game.round || 0);
  const fillKey = `${code}:w:${roundKey}`;
  if (ransomWriteHurryFills.has(fillKey)) return game;
  ransomWriteHurryFills.add(fillKey);
  try {
    const waiting = ransomWaitingWriters(game, players);
    const hurryText = await generateRansomWriteHurry({ waitingNames: waiting })
      || fallbackRansomWriteHurry(waiting);
    const latestRoom = await loadRoom(sql, code);
    const latest = parseState(latestRoom);
    if (!latest || latest.phase !== 'writing') return latest;
    if (latest.writeHurryReady && latest.writeHurryKey === roundKey) return latest;
    const stillWaiting = ransomWaitingWriters(latest, players);
    if (!stillWaiting.length || allNotesIn(latest, players.map((player) => player.id))) return latest;
    if (!ransomWriteHurryDue(latest, players)) return latest;
    const next = setRansomWriteHurry(
      latest,
      hurryText || fallbackRansomWriteHurry(stillWaiting),
      roundKey,
    );
    await saveRoomState(sql, code, 'writing', next);
    return next;
  } finally {
    ransomWriteHurryFills.delete(fillKey);
  }
}

async function fillRansomScoreboard(sql, code, game, players) {
  if (!game || (game.phase !== 'scoreboard' && game.phase !== 'finished') || game.scoreboardReady) {
    return game;
  }
  if (ransomScoreboardFills.has(code)) return game;
  ransomScoreboardFills.add(code);
  try {
    return await fillRansomScoreboardNow(sql, code, game, players);
  } finally {
    ransomScoreboardFills.delete(code);
  }
}

async function fillRansomScoreboardNow(sql, code, game, players) {
  const leaders = ransomLeaders(players);
  const finished = game.phase === 'finished';
  const scoreboardText = await generateRansomScoreboard({ leaders, finished });
  const latestRoom = await loadRoom(sql, code);
  const latest = parseState(latestRoom);
  if (!latest || (latest.phase !== 'scoreboard' && latest.phase !== 'finished') || latest.scoreboardReady) {
    return latest;
  }
  if (latest.phase !== game.phase) return latest;
  const next = setRansomScoreboardText(
    latest,
    scoreboardText || fallbackRansomScoreboard(leaders, { finished }),
  );
  await saveRoomState(sql, code, latest.phase === 'finished' ? 'finished' : 'scoreboard', next);
  return next;
}

async function tickRansomRoom(sql, room, players) {
  let current = room;
  let game = parseState(current);
  if (!game || current.status === 'lobby') {
    if (game?.testMode && game.botHost && current.status === 'lobby' && players.length >= RANSOM_MIN_PLAYERS) {
      const created = current.created_at instanceof Date
        ? current.created_at.getTime()
        : Date.parse(current.created_at);
      if (!Number.isFinite(created) || Date.now() >= created + 1800) {
        if (await claimStatus(sql, current.code, 'lobby', 'intro')) {
          const hostPlayerId = await hostPlayerIdFor(sql, current);
          await beginRansomIntro(sql, current.code, {
            ...game,
            tvRead: !hostPlayerId,
          });
        }
      }
      return loadRoom(sql, current.code);
    }
    return current;
  }

  if (game.testMode) {
    await sql`
      UPDATE party_players
      SET last_seen_at = now()
      WHERE room_code = ${current.code} AND COALESCE(is_bot, false) = true
    `;
    const botNext = tickRansomBots(game, players);
    if (botNext !== game) {
      await saveRoomState(sql, current.code, botNext.phase, botNext);
      current = await loadRoom(sql, current.code);
      game = parseState(current);
      if (!game) return current;
    }
  }

  const ids = players.map((p) => p.id);
  if (game.phase === 'writing' && allNotesIn(game, ids)) {
    const advanced = advancePhase(game, players);
    await saveRoomState(sql, current.code, advanced.phase, advanced);
    current = await loadRoom(sql, current.code);
    game = parseState(current);
    if (!game) return current;
  } else if (game.phase === 'voting' && allVotesIn(game, ids)) {
    const advanced = advancePhase(game, players);
    await applyRansomDelta(sql, players, advanced.pendingDelta);
    advanced.pendingDelta = null;
    await saveRoomState(sql, current.code, advanced.phase, advanced);
    current = await loadRoom(sql, current.code);
    game = parseState(current);
    players = await loadPlayers(sql, current.code);
    if (!game) return current;
  }

  const timed = tickRansomDeadlines(game, players);
  if (timed !== game) {
    if (timed.phase === 'reveal' && timed.pendingDelta) {
      await applyRansomDelta(sql, players, timed.pendingDelta);
      timed.pendingDelta = null;
    }
    await saveRoomState(sql, current.code, timed.phase === 'finished' ? 'finished' : timed.phase, timed);
    current = await loadRoom(sql, current.code);
    game = parseState(current);
    players = await loadPlayers(sql, current.code);
    if (!game) return current;
  }
  if (game && game.phase === 'voting' && game.voteOpen && ransomVoteHurryDue(game, players)) {
    await fillRansomVoteHurry(sql, current.code, game, players);
    current = await loadRoom(sql, current.code);
    game = parseState(current);
  }
  if (game && game.phase === 'writing' && ransomWriteHurryDue(game, players)) {
    await fillRansomWriteHurry(sql, current.code, game, players);
    current = await loadRoom(sql, current.code);
    game = parseState(current);
  }
  if (game && (game.phase === 'scoreboard' || game.phase === 'finished') && !game.scoreboardReady) {
    await fillRansomScoreboard(sql, current.code, game, players);
    current = await loadRoom(sql, current.code);
  }
  return current;
}

async function handleSubmitNote(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.room.game_id !== 'ransom') return json(res, 400, { error: 'That is not a Ransom room' });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can submit a note' });
  const game = parseState(gate.room);
  if (!game || game.phase !== 'writing') return json(res, 409, { error: 'Not writing right now' });
  const players = await loadPlayers(sql, gate.code);
  const playerIds = players.map((player) => player.id);
  if (allNotesIn(game, playerIds)) {
    return json(res, 409, { error: 'Everyone is done writing' });
  }
  const match = (game.matchups || []).find((row) => row.id === body.matchupId);
  if (!match || !(match.playerIds || []).includes(gate.ident.player.id)) {
    return json(res, 403, { error: 'That prompt is not yours' });
  }
  match.notes = { ...(match.notes || {}), [gate.ident.player.id]: normalizeNote(body.note, match) };
  await saveRoomState(sql, gate.code, 'writing', game);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleSaveNote(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.room.game_id !== 'ransom') return json(res, 400, { error: 'That is not a Ransom room' });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can save a note' });
  const game = parseState(gate.room);
  if (!game || game.phase !== 'writing') return json(res, 409, { error: 'Not writing right now' });
  const players = await loadPlayers(sql, gate.code);
  const playerIds = players.map((player) => player.id);
  if (allNotesIn(game, playerIds)) {
    return json(res, 409, { error: 'Everyone is done writing' });
  }
  const match = (game.matchups || []).find((row) => row.id === body.matchupId);
  if (!match || !(match.playerIds || []).includes(gate.ident.player.id)) {
    return json(res, 403, { error: 'That prompt is not yours' });
  }
  match.notes = {
    ...(match.notes || {}),
    [gate.ident.player.id]: normalizeNote(body.note, match, { draft: true }),
  };
  await saveRoomState(sql, gate.code, 'writing', game);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleVoteNote(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.room.game_id !== 'ransom') return json(res, 400, { error: 'That is not a Ransom room' });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can vote' });
  const game = parseState(gate.room);
  if (!game || game.phase !== 'voting') return json(res, 409, { error: 'Not voting right now' });
  if (!game.voteOpen) return json(res, 409, { error: 'Wait for the TV to finish reading' });
  const match = game.matchups?.[game.voteIndex];
  const players = await loadPlayers(sql, gate.code);
  const seated = players.map((p) => p.id).filter((id) => (game.assignments?.[id] || []).length);
  if (!match || !matchupVoters(match, seated).includes(gate.ident.player.id)) {
    return json(res, 403, { error: 'You sat this matchup out' });
  }
  const choice = String(body.choiceId || '');
  if (!(match.playerIds || []).includes(choice)) {
    return json(res, 400, { error: 'Pick one of the notes' });
  }
  match.votes = { ...(match.votes || {}), [gate.ident.player.id]: choice };
  match.hearts = { ...(match.hearts || {}) };
  await saveRoomState(sql, gate.code, 'voting', game);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleHeartNote(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.room.game_id !== 'ransom') return json(res, 400, { error: 'That is not a Ransom room' });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can heart a note' });
  const game = parseState(gate.room);
  if (!game || (game.phase !== 'voting' && game.phase !== 'reveal')) {
    return json(res, 409, { error: 'Hearts are only open during a matchup' });
  }
  const match = game.matchups?.[game.voteIndex];
  const players = await loadPlayers(sql, gate.code);
  const seated = players.map((p) => p.id).filter((id) => (game.assignments?.[id] || []).length);
  const voterId = gate.ident.player.id;
  if (!ransomCanHeart(game, voterId, seated)) {
    if (!match?.votes?.[voterId]) return json(res, 409, { error: 'Vote first, then heart the notes you liked' });
    if (game.phase === 'voting' && !game.voteOpen) return json(res, 409, { error: 'Wait for the TV to finish reading' });
    return json(res, 409, { error: 'Hearts are closed for this matchup' });
  }

  match.hearts = { ...(match.hearts || {}) };
  const authorId = String(body.authorId || '');
  if (!(match.playerIds || []).includes(authorId)) {
    return json(res, 400, { error: 'Pick a note to heart' });
  }
  const current = Array.isArray(match.hearts[voterId]) ? [...match.hearts[voterId]] : [];
  match.hearts[voterId] = current.includes(authorId)
    ? current.filter((id) => id !== authorId)
    : [...current, authorId];
  if (game.phase === 'reveal' && match.result) {
    const { result, adjust } = ransomHeartScoreAdjust(match, game.round);
    match.result = result;
    if (adjust) await applyRansomDelta(sql, players, adjust);
  }
  await saveRoomState(sql, gate.code, game.phase, game);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleRansomNext(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can skip ahead' });
  if (gate.room.game_id !== 'ransom') return json(res, 400, { error: 'That is not a Ransom room' });
  const game = parseState(gate.room);
  const players = await loadPlayers(sql, gate.code);
  if (!game || game.phase === 'lobby') return json(res, 409, { error: 'Nothing to skip' });
  const advanced = advancePhase(game, players, { timedOut: true });
  if (advanced.phase === 'reveal' && advanced.pendingDelta) {
    await applyRansomDelta(sql, players, advanced.pendingDelta);
    advanced.pendingDelta = null;
  }
  await saveRoomState(sql, gate.code, advanced.phase === 'finished' ? 'finished' : advanced.phase, advanced);
  let room = await loadRoom(sql, gate.code);
  const nextGame = parseState(room);
  if (nextGame && (nextGame.phase === 'scoreboard' || nextGame.phase === 'finished') && !nextGame.scoreboardReady) {
    await fillRansomScoreboard(sql, gate.code, nextGame, players);
    room = await loadRoom(sql, gate.code);
  }
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleRansomVoteOpen(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can open voting' });
  if (gate.room.game_id !== 'ransom') return json(res, 400, { error: 'That is not a Ransom room' });
  const game = parseState(gate.room);
  if (!game || game.phase !== 'voting') return json(res, 409, { error: 'Not voting right now' });
  const opened = openRansomVote(game);
  if (opened !== game) await saveRoomState(sql, gate.code, 'voting', opened);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleCreateTest(req, res, sql) {
  const body = readBody(req);
  const gameId = String(body.gameId || 'herd');
  const game = GAMES[gameId];
  if (!game) return json(res, 400, { error: 'Unknown game' });
  if (game.id !== 'herd' && game.id !== 'ransom') {
    return json(res, 400, { error: 'Test Mode is not ready for that game' });
  }
  if (game.id !== 'ransom') {
    const admin = await herdAdminUser(req);
    if (!admin) return json(res, 403, { error: 'Test Mode is admin only' });
  }

  const tvHost = game.id === 'ransom' && (body.tvHost === true || body.tvHost === 'true' || body.tvHost === 1);
  const name = normalizeName(body.name) || (tvHost ? 'TV' : '');
  if (name.length < 1) return json(res, 400, { error: 'Pick a name' });

  const playAsHost = !tvHost && body.playAsHost !== false && body.playAsHost !== 'false' && body.playAsHost !== 0;
  const maxBots = tvHost ? MAX_PLAYERS : MAX_PLAYERS - 1;
  const minBots = tvHost ? 3 : 2;
  const botCount = Math.min(maxBots, Math.max(minBots, Math.round(Number(body.botCount) || minBots)));

  await prune(sql);

  let code = '';
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = randomCode();
    const existing = await loadRoom(sql, candidate);
    if (!existing) {
      code = candidate;
      break;
    }
  }
  if (!code) return json(res, 503, { error: 'Could not open a room. Try again.' });

  const hostToken = randomToken();
  const humanToken = playAsHost || tvHost ? hostToken : randomToken();
  await sql`
    INSERT INTO party_rooms (code, game_id, host_token, status)
    VALUES (${code}, ${gameId}, ${hostToken}, 'lobby')
  `;

  const botNames = pickBotNames(botCount, [name]);
  const cowLook = game.id === 'ransom' ? ransomLookFromBody(body) : cowLookFromBody(body);

  if (playAsHost) {
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO party_players (id, room_code, name, player_token, cow_look, is_bot)
      VALUES (${id}, ${code}, ${name}, ${humanToken}, ${JSON.stringify(cowLook)}::jsonb, false)
    `;
  }

  let firstBotId = null;
  for (let i = 0; i < botNames.length; i += 1) {
    const id = crypto.randomUUID();
    const token = randomToken();
    const look = game.id === 'ransom' ? randomRansomLook() : randomBotLook();
    if (i === 0) firstBotId = id;
    await sql`
      INSERT INTO party_players (id, room_code, name, player_token, cow_look, is_bot)
      VALUES (${id}, ${code}, ${botNames[i]}, ${token}, ${JSON.stringify(look)}::jsonb, true)
    `;
  }

  if (!playAsHost && firstBotId && game.id !== 'ransom') {
    await sql`
      UPDATE party_players
      SET player_token = ${hostToken}
      WHERE id = ${firstBotId} AND room_code = ${code}
    `;
  }

  if (!playAsHost && !tvHost) {
    const id = crypto.randomUUID();
    await sql`
      INSERT INTO party_players (id, room_code, name, player_token, cow_look, is_bot)
      VALUES (${id}, ${code}, ${name}, ${humanToken}, ${JSON.stringify(cowLook)}::jsonb, false)
    `;
  }

  const targetScore = clampTargetScore(body.targetScore);
  await saveRoomState(sql, code, 'lobby', {
    hostPlays: game.id === 'ransom' ? playAsHost : true,
    options: game.id === 'ransom'
      ? { writeSec: RANSOM_WRITE_SEC_DEFAULT }
      : { targetScore, answerTimerSec: 0 },
    testMode: true,
    botHost: tvHost || !playAsHost,
  });

  const room = await loadRoom(sql, code);
  const snap = await snapshot(sql, room, humanToken, 0);
  if (playAsHost || tvHost) return json(res, 200, { ...snap, hostToken: humanToken });
  return json(res, 200, { ...snap, playerToken: humanToken });
}

async function hostPlayerIdFor(sql, room) {
  const hostRows = await sql`
    SELECT id FROM party_players
    WHERE room_code = ${room.code} AND player_token = ${room.host_token}
    LIMIT 1
  `;
  return hostRows[0]?.id || null;
}

async function removePlayerFromRoom(sql, code, room, playerId) {
  await sql`DELETE FROM party_answers WHERE room_code = ${code} AND player_id = ${playerId}`;
  await sql`
    DELETE FROM party_moos
    WHERE room_code = ${code}
      AND (from_player_id = ${playerId} OR target_player_id = ${playerId})
  `;
  await sql`DELETE FROM party_players WHERE room_code = ${code} AND id = ${playerId}`;

  const game = parseState(room);
  if (!game) return;
  let next = { ...game };
  let dirty = false;
  if (Array.isArray(game.vetoIds) && game.vetoIds.includes(playerId)) {
    next.vetoIds = game.vetoIds.filter((id) => id !== playerId);
    dirty = true;
  }
  if (game.madCowId === playerId) {
    next.madCowId = null;
    dirty = true;
    await sql`UPDATE party_players SET is_pink = false WHERE room_code = ${code}`;
  }
  if (room.game_id === 'ransom' && game.phase && game.phase !== 'lobby') {
    next.matchups = (game.matchups || []).map((match) => {
      const notes = { ...(match.notes || {}) };
      if ((match.playerIds || []).includes(playerId) && !noteIsSubmitted(notes[playerId])) {
        notes[playerId] = {
          pieces: Array.isArray(notes[playerId]?.pieces) ? notes[playerId].pieces : [],
          submittedAt: new Date().toISOString(),
        };
      }
      const votes = { ...(match.votes || {}) };
      delete votes[playerId];
      return { ...match, notes, votes };
    });
    if (next.assignments) {
      const { [playerId]: _drop, ...rest } = next.assignments;
      next.assignments = rest;
    }
    dirty = true;
  }
  if (dirty) {
    await saveRoomState(sql, code, room.status === 'lobby' ? 'lobby' : (game.phase || room.status), next);
  }
}

async function handleBoot(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can boot someone' });

  const playerId = String(body.playerId || '');
  if (!playerId) return json(res, 400, { error: 'Pick a player' });

  const hostId = await hostPlayerIdFor(sql, gate.room);
  if (playerId === hostId) return json(res, 400, { error: 'You cannot boot yourself' });

  const players = await loadPlayers(sql, gate.code);
  if (!players.some((p) => p.id === playerId)) {
    return json(res, 404, { error: 'That cow already left' });
  }

  await removePlayerFromRoom(sql, gate.code, gate.room, playerId);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handlePeek(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });

  const players = await loadPlayers(sql, code);
  const hostId = await hostPlayerIdFor(sql, room);
  const game = parseState(room);
  const phase = room.status === 'lobby' ? 'lobby' : (game?.phase || room.status);

  return json(res, 200, {
    code: room.code,
    gameId: room.game_id,
    status: room.status,
    phase,
    canLateJoin: room.status !== 'lobby' && !game?.testMode,
    players: players.filter((p) => !p.is_bot).map((p) => ({
      id: p.id,
      name: p.name,
      isHost: p.id === hostId,
    })),
  });
}

async function handleClaim(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const playerId = String(body.playerId || '');
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });
  if (!playerId) return json(res, 400, { error: 'Pick who you are' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });

  const players = await loadPlayers(sql, code);
  const player = players.find((p) => p.id === playerId);
  if (!player) return json(res, 404, { error: 'That name is not in this herd anymore' });
  if (player.is_bot) return json(res, 403, { error: 'That cow is not available' });

  const newToken = randomToken();
  await sql`
    UPDATE party_players
    SET player_token = ${newToken},
        last_seen_at = now()
    WHERE id = ${playerId} AND room_code = ${code}
  `;

  const nextRoom = await loadRoom(sql, code);
  const snap = await snapshot(sql, nextRoom, newToken, 0);
  return json(res, 200, { ...snap, playerToken: newToken, playerId });
}

function wantsExitTest(body) {
  return body.exitTest === true
    || body.exitTest === 'true'
    || body.exitTest === 1
    || body.exitTestMode === true
    || body.exitTestMode === 'true';
}

async function deleteTestRoomIfAllowed(req, res, sql, room, token) {
  const game = parseState(room);
  if (!game?.testMode) {
    return json(res, 409, { error: 'This room is not in test mode' });
  }
  const ident = await identify(sql, room, token);
  const admin = await herdAdminUser(req);
  if (ident.role === 'guest' && !admin) {
    return json(res, 403, { error: 'You are not in this herd' });
  }
  await sql`DELETE FROM party_rooms WHERE code = ${room.code}`;
  return json(res, 200, { ok: true, exitedTest: true });
}

async function handleLeave(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const token = String(body.token || '');
  if (!code || !token) return json(res, 400, { error: 'Missing room' });

  const room = await loadRoom(sql, code);
  if (!room) return json(res, 200, { ok: true });

  if (wantsExitTest(body)) {
    return deleteTestRoomIfAllowed(req, res, sql, room, token);
  }

  if (token === room.host_token) {
    await sql`DELETE FROM party_rooms WHERE code = ${code}`;
    return json(res, 200, { ok: true });
  }

  const streamTokens = streamTokensFrom(room);
  if (streamTokens.includes(token)) {
    await sql`
      UPDATE party_rooms
      SET stream_tokens = ${JSON.stringify(streamTokens.filter((item) => item !== token))}::jsonb
      WHERE code = ${code}
    `;
    return json(res, 200, { ok: true });
  }

  await sql`
    DELETE FROM party_players
    WHERE room_code = ${code} AND player_token = ${token}
  `;
  return json(res, 200, { ok: true });
}

async function requireMember(sql, body) {
  const code = normalizeCode(body.code);
  const token = String(body.token || '');
  const room = await loadRoom(sql, code);
  if (!room) return { error: 'No room with that code', status: 404 };
  const ident = await identify(sql, room, token);
  if (ident.role === 'guest') return { error: 'You are not in this herd', status: 403 };
  return { room, ident, code, token };
}

async function handleSetOptions(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can change options' });
  if (gate.room.status !== 'lobby') {
    return json(res, 409, { error: 'Change options before starting' });
  }

  const game = parseState(gate.room) || {};
  const options = mergeLobbyOptions(game.options || {}, body, gate.room);
  await saveRoomState(sql, gate.code, 'lobby', { ...game, options });
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleSetCowLook(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (!gate.ident.player) {
    return json(res, 403, {
      error: gate.room.game_id === 'ransom'
        ? 'Join the room to customize your disguise'
        : 'Join the herd to customize your cow',
    });
  }
  if (gate.room.status !== 'lobby') {
    return json(res, 409, {
      error: gate.room.game_id === 'ransom'
        ? 'Customize your disguise in the lobby before the game starts'
        : 'Customize your cow in the lobby before the game starts',
    });
  }

  const cowLook = gate.room.game_id === 'ransom' ? ransomLookFromBody(body) : cowLookFromBody(body);
  await sql`
    UPDATE party_players
    SET cow_look = ${JSON.stringify(cowLook)}::jsonb
    WHERE room_code = ${gate.code} AND id = ${gate.ident.player.id}
  `;

  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, Number(body.afterMoo) || 0));
}

async function handleStart(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can start' });
  if (gate.room.status !== 'lobby') return json(res, 409, { error: 'Already started' });
  const players = await loadPlayers(sql, gate.code);
  if (gate.room.game_id === 'ransom') {
    if (players.length < RANSOM_MIN_PLAYERS) {
      return json(res, 400, { error: 'Need at least 3 players to start' });
    }
    if (!(await claimStatus(sql, gate.code, 'lobby', 'intro'))) {
      return json(res, 409, { error: 'Already started' });
    }
    const prev = parseState(gate.room) || {};
    await beginRansomIntro(sql, gate.code, {
      ...prev,
      tvRead: !gate.ident.player,
    });
    const started = await loadRoom(sql, gate.code);
    return json(res, 200, await snapshot(sql, started, gate.token, 0));
  }
  if (gate.room.game_id !== 'herd') {
    return json(res, 409, { error: 'That game cannot start yet' });
  }

  if (players.length < MIN_PLAYERS) {
    return json(res, 400, { error: 'Need at least 3 cows to start' });
  }

  if (!(await claimStatus(sql, gate.code, 'lobby', 'answering'))) {
    return json(res, 409, { error: 'Already started' });
  }

  await startRound(sql, gate.room, players, {
    round: 0,
    usedPrompts: [],
    madCowId: null,
    options: { targetScore: roomTargetScore(gate.room) },
  });
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleAnswer(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can answer' });

  const room = gate.room;
  const game = parseState(room);
  if (!game || game.phase !== 'answering') {
    return json(res, 409, { error: 'Not answering right now' });
  }

  const bodyEpoch = Number(body.answerEpoch);
  const epoch = Number(game.answerEpoch || 0);
  if (!Number.isFinite(bodyEpoch) || bodyEpoch !== epoch) {
    return json(res, 409, { error: 'That question changed. Answer again.' });
  }

  let answer = normalizeAnswer(body.answer);
  const timerSec = answerTimerSecFromOptions(game.options);
  const deadline = Date.parse(game.answerDeadlineAt || '');
  const timedOut = body.timedOut === true || body.timedOut === 'true' || body.timedOut === 1;
  const pastDeadline = timerSec > 0 && Number.isFinite(deadline) && Date.now() >= deadline;

  if (!answer) {
    if (timedOut || pastDeadline || isNoAnswer(body.answer)) {
      answer = HERD_NO_ANSWER;
    } else {
      return json(res, 400, { error: 'Write an answer' });
    }
  }

  if (isNoAnswer(answer)) answer = HERD_NO_ANSWER;

  const ok = await upsertRoundAnswer(sql, gate.code, game, gate.ident.player.id, answer);
  if (!ok) {
    return json(res, 409, { error: 'That question changed. Answer again.' });
  }

  const nextRoom = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, nextRoom, gate.token, Number(body.afterMoo) || 0));
}

async function handleChat(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (!gate.ident.player) return json(res, 403, { error: 'Join the herd to chat' });

  const text = normalizeChat(body.message);
  if (!text) return json(res, 400, { error: 'Write a message' });

  await sql`
    INSERT INTO party_chat (room_code, player_id, name, body)
    VALUES (${gate.code}, ${gate.ident.player.id}, ${gate.ident.player.name}, ${text})
  `;

  const nextRoom = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, nextRoom, gate.token, Number(body.afterMoo) || 0));
}

async function handleMoo(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can moo' });

  const game = parseState(gate.room);
  if (!game || game.phase !== 'answering') {
    return json(res, 409, { error: 'No one to moo at' });
  }

  const players = await loadPlayers(sql, gate.code);
  const answered = await answeredIdsFor(sql, gate.room);
  const waiting = players.filter((p) => !answered.has(p.id));
  if (waiting.length !== 1) return json(res, 409, { error: 'Wait until one cow is left' });
  if (waiting[0].id === gate.ident.player.id) {
    return json(res, 400, { error: 'You cannot moo at yourself' });
  }

  await sql`
    INSERT INTO party_moos (room_code, target_player_id, from_player_id)
    VALUES (${gate.code}, ${waiting[0].id}, ${gate.ident.player.id})
  `;

  const nextRoom = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, nextRoom, gate.token, Number(body.afterMoo) || 0));
}

async function resetToLobby(sql, code) {
  const room = await loadRoom(sql, code);
  await sql`
    UPDATE party_players
    SET score = 0, is_pink = false
    WHERE room_code = ${code}
  `;
  await sql`DELETE FROM party_answers WHERE room_code = ${code}`;
  await sql`DELETE FROM party_moos WHERE room_code = ${code}`;
  const prevGame = parseState(room);
  if (room.game_id === 'ransom') {
    await saveRoomState(sql, code, 'lobby', {
      hostPlays: Boolean(prevGame?.hostPlays),
      testMode: Boolean(prevGame?.testMode),
      botHost: Boolean(prevGame?.botHost),
      tvRead: Boolean(prevGame?.tvRead),
      options: { writeSec: ransomWriteSec(prevGame) },
    });
    return;
  }
  const targetScore = roomTargetScore(room);
  await saveRoomState(sql, code, 'lobby', {
    hostPlays: Boolean(prevGame?.hostPlays),
    options: {
      targetScore,
      answerTimerSec: answerTimerSecFromOptions(prevGame?.options),
    },
    botPlan: null,
  });
}

async function writeBoard(sql, code, players, scores, madCowId) {
  for (const player of players) {
    const score = Math.max(0, Number(scores[player.id] ?? player.score ?? 0) || 0);
    await sql`
      UPDATE party_players
      SET score = ${score},
          is_pink = ${player.id === madCowId}
      WHERE id = ${player.id}
    `;
  }
}

function groupsFromBody(body, playerIds) {
  const raw = Array.isArray(body.groups) ? body.groups : null;
  if (!raw) return null;
  const seen = new Set();
  const groups = [];
  for (const group of raw) {
    const members = [...new Set((Array.isArray(group) ? group : group?.memberIds || [])
      .filter((id) => playerIds.includes(id) && !seen.has(id)))];
    members.forEach((id) => seen.add(id));
    if (members.length) groups.push(members);
  }
  for (const id of playerIds) {
    if (!seen.has(id)) groups.push([id]);
  }
  return groups;
}

async function applyRoundGroups(sql, room, game, players, roundN, groups) {
  const history = [...(game.history || [])];
  const entry = history.find((round) => round.round === roundN && !round.skipped);
  if (!entry) return { error: 'That round is not in the books', status: 404 };

  const playerIds = players.map((p) => p.id);
  const scored = scoreRound(playerIds, groups);
  const answersById = entry.answers || {};
  const nextHistory = history.map((round) => {
    if (round.skipped || round.round !== roundN) return round;
    return {
      ...round,
      groups: scored.groups.map((memberIds) => ({
        memberIds,
        answers: memberIds.map((id) => answersById[id] || ''),
        scored: scored.scorers.includes(memberIds[0]),
      })),
      scorers: scored.scorers,
      roundMadCowId: scored.madCowId,
    };
  });

  let madCowId = null;
  for (const round of nextHistory) {
    if (round.skipped) continue;
    if (round.roundMadCowId) madCowId = round.roundMadCowId;
    round.madCowId = madCowId;
  }

  const replay = replayHistory(playerIds, nextHistory);
  const nextPlayers = players.map((p) => ({ id: p.id, score: replay.scores[p.id] || 0 }));
  await writeBoard(sql, room.code, players, replay.scores, madCowId);

  const goal = targetScoreFromGame(game, room);
  const goalReachedOrder = goalReachedOrderFromHistory(playerIds, nextHistory, madCowId, goal);
  const winner = findWinner(nextPlayers, madCowId, goal, goalReachedOrder);
  const current = nextHistory.find((round) => round.round === game.round && !round.skipped);
  if (current) {
    current.scores = Object.fromEntries(nextPlayers.map((p) => [p.id, p.score]));
  }

  const nextState = {
    ...game,
    history: nextHistory,
    madCowId,
    winnerId: winner?.id || null,
    goalReachedOrder,
    disputed: false,
    holdReveal: game.phase === 'reveal' || game.phase === 'finished',
  };

  if ((game.phase === 'reveal' || game.phase === 'finished') && current && roundN === game.round) {
    nextState.reveal = {
      ...(game.reveal || {}),
      groups: current.groups,
      scorers: current.scorers,
      madCowId,
      newMadCow: Boolean(current.roundMadCowId),
      scores: current.scores,
      winnerId: winner?.id || null,
    };
    nextState.revealStartedAt = new Date().toISOString();
    nextState.phase = 'reveal';
    await saveRoomState(sql, room.code, 'reveal', nextState);
  } else if (game.phase === 'finished' && !winner) {
    nextState.phase = 'reveal';
    nextState.holdReveal = true;
    await saveRoomState(sql, room.code, 'reveal', nextState);
  } else {
    await saveRoomState(sql, room.code, room.status === 'lobby' ? 'lobby' : game.phase, nextState);
  }

  return { ok: true };
}

async function handleAgain(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can play again' });
  if (gate.room.status !== 'finished') {
    return json(res, 409, { error: 'The stampede is still going' });
  }

  await resetToLobby(sql, gate.code);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleCancel(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can cancel' });
  if (gate.room.status === 'lobby') return json(res, 409, { error: 'Already in the lobby' });

  await resetToLobby(sql, gate.code);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleExitTest(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const token = String(body.token || '');
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Missing room' });
  if (!token) return json(res, 400, { error: 'Missing room' });

  const room = await loadRoom(sql, code);
  if (!room) return json(res, 200, { ok: true, exitedTest: true });
  return deleteTestRoomIfAllowed(req, res, sql, room, token);
}

async function handleRequestLateJoin(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const name = normalizeName(body.name);
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });
  if (name.length < 1) return json(res, 400, { error: 'Pick a name' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });
  if (room.status === 'lobby') {
    return json(res, 409, { error: 'That game has not started yet — join normally' });
  }

  const game = parseState(room);
  if (game?.testMode) return json(res, 403, { error: 'Late join is not available in test mode' });

  const players = await loadPlayers(sql, code);
  if (players.filter((p) => !p.is_bot).length >= MAX_PLAYERS) {
    return json(res, 409, { error: 'This herd is full' });
  }

  const lower = name.toLowerCase();
  if (players.some((p) => !p.is_bot && p.name.toLowerCase() === lower)) {
    return json(res, 409, { error: 'That name is already in this herd — tap it above to reclaim' });
  }

  const requests = lateJoinRequestsFrom(game);
  if (requests.some((row) => String(row.name || '').toLowerCase() === lower)) {
    return json(res, 409, { error: 'You already asked to join with that name' });
  }

  const request = {
    id: crypto.randomUUID(),
    name,
    cowLook: room.game_id === 'ransom' ? ransomLookFromBody(body) : cowLookFromBody(body),
    requestedAt: new Date().toISOString(),
  };
  await patchGameState(sql, room, {
    lateJoinRequests: [...requests, request].slice(-10),
  });

  return json(res, 200, { ok: true, requestId: request.id });
}

async function handleLateJoinStatus(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const requestId = String(body.requestId || '');
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });
  if (!requestId) return json(res, 400, { error: 'Missing request' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });

  const game = parseState(room);
  const approved = game?.lateJoinApproved?.[requestId];
  if (approved?.playerToken) {
    const { [requestId]: _drop, ...restApproved } = game.lateJoinApproved || {};
    await patchGameState(sql, room, { lateJoinApproved: restApproved });
    const snap = await snapshot(sql, room, approved.playerToken, 0);
    return json(res, 200, {
      status: 'approved',
      playerToken: approved.playerToken,
      playerId: approved.playerId,
      room: snap.room,
    });
  }

  if (lateJoinRequestsFrom(game).some((row) => row.id === requestId)) {
    return json(res, 200, { status: 'pending' });
  }

  return json(res, 200, { status: 'denied' });
}

async function handleApproveLateJoin(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can approve late join' });

  const requestId = String(body.requestId || '');
  if (!requestId) return json(res, 400, { error: 'Pick a request' });

  let room = gate.room;
  let game = parseState(room);
  const requests = lateJoinRequestsFrom(game);
  const request = requests.find((row) => row.id === requestId);
  if (!request) return json(res, 404, { error: 'That request is gone' });

  const players = await loadPlayers(sql, gate.code);
  if (players.filter((p) => !p.is_bot).length >= MAX_PLAYERS) {
    return json(res, 409, { error: 'This herd is full' });
  }

  const lower = String(request.name || '').toLowerCase();
  if (players.some((p) => !p.is_bot && p.name.toLowerCase() === lower)) {
    await patchGameState(sql, room, {
      lateJoinRequests: requests.filter((row) => row.id !== requestId),
    });
    return json(res, 409, { error: 'That name was taken before you could approve' });
  }

  const id = crypto.randomUUID();
  const playerToken = randomToken();
  const cowLook = request.cowLook
    || (gate.room.game_id === 'ransom' ? ransomLookFromBody({}) : cowLookFromBody({}));
  try {
    await sql`
      INSERT INTO party_players (id, room_code, name, player_token, cow_look)
      VALUES (${id}, ${gate.code}, ${request.name}, ${playerToken}, ${JSON.stringify(cowLook)}::jsonb)
    `;
  } catch (e) {
    const msg = String(e?.message || '');
    if (/unique|duplicate/i.test(msg)) {
      return json(res, 409, { error: 'That name is already in this herd' });
    }
    throw e;
  }

  const nextRequests = requests.filter((row) => row.id !== requestId);
  const nextApproved = { ...(game.lateJoinApproved || {}), [requestId]: { playerToken, playerId: id } };
  await patchGameState(sql, room, {
    lateJoinRequests: nextRequests,
    lateJoinApproved: nextApproved,
  });

  room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleCancelLateJoin(req, res, sql) {
  const body = readBody(req);
  const code = normalizeCode(body.code);
  const requestId = String(body.requestId || '');
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });
  if (!requestId) return json(res, 400, { error: 'Missing request' });

  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });

  const game = parseState(room);
  const requests = lateJoinRequestsFrom(game);
  if (!requests.some((row) => row.id === requestId)) {
    return json(res, 200, { ok: true });
  }

  await patchGameState(sql, room, {
    lateJoinRequests: requests.filter((row) => row.id !== requestId),
  });

  return json(res, 200, { ok: true });
}

async function handleDenyLateJoin(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can deny late join' });

  const requestId = String(body.requestId || '');
  if (!requestId) return json(res, 400, { error: 'Pick a request' });

  const game = parseState(gate.room);
  const requests = lateJoinRequestsFrom(game);
  if (!requests.some((row) => row.id === requestId)) {
    return json(res, 404, { error: 'That request is gone' });
  }

  await patchGameState(sql, gate.room, {
    lateJoinRequests: requests.filter((row) => row.id !== requestId),
  });

  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function skipToNewPrompt(sql, code, game) {
  if (!game || (game.phase !== 'answering' && game.phase !== 'judging')) {
    return { error: 'That question is already scored', status: 409 };
  }
  if (game.scoredRound === game.round) {
    return { error: 'That question is already scored', status: 409 };
  }

  let promptIdx = Number.isInteger(game.promptIdx) ? game.promptIdx : PROMPTS.indexOf(game.prompt);
  if (promptIdx >= 0) {
    await sql`
      INSERT INTO party_banned_prompts (prompt_idx, prompt)
      VALUES (${promptIdx}, ${game.prompt || PROMPTS[promptIdx] || ''})
      ON CONFLICT (prompt_idx) DO NOTHING
    `;
  }

  const history = upsertHistory(game.history, {
    round: game.round,
    prompt: game.prompt,
    promptIdx: game.promptIdx,
    skipped: true,
    answers: {},
    groups: [],
    scorers: [],
    madCowId: game.madCowId || null,
    scores: {},
  });

  await sql`DELETE FROM party_answers WHERE room_code = ${code} AND round_n = ${game.round}`;
  await sql`DELETE FROM party_moos WHERE room_code = ${code}`;

  const used = [...(game.usedPrompts || [])];
  if (Number.isInteger(game.promptIdx) && !used.includes(game.promptIdx)) used.push(game.promptIdx);
  const banned = await loadBanned(sql);
  const picked = pickPrompt(used, banned);
  used.push(picked.idx);

  const players = await loadPlayers(sql, code);
  await saveRoomState(sql, code, 'answering', {
    round: game.round,
    prompt: picked.prompt,
    promptIdx: picked.idx,
    usedPrompts: used,
    history,
    phase: 'answering',
    madCowId: game.madCowId || null,
    winnerId: null,
    reveal: null,
    revealStartedAt: null,
    revealMs: revealDurationMs(players.length),
    disputed: false,
    holdReveal: false,
    disputedBy: null,
    vetoIds: [],
    options: game.options || { targetScore: WIN_SCORE },
    skipNoticeId: Number(game.skipNoticeId || 0) + 1,
    botPlan: null,
    answerEpoch: Number(game.answerEpoch || 0) + 1,
  });

  return { room: await loadRoom(sql, code) };
}

async function handleSkip(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can skip' });

  const game = parseState(gate.room);
  const result = await skipToNewPrompt(sql, gate.code, game);
  if (result.error) return json(res, result.status, { error: result.error });

  return json(res, 200, await snapshot(sql, result.room, gate.token, 0));
}

async function handleVeto(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role === 'host') return json(res, 403, { error: 'Only non-host players can veto' });
  if (!gate.ident.player) return json(res, 403, { error: 'Only players can veto' });

  const game = parseState(gate.room);
  if (!game || game.phase !== 'answering') {
    return json(res, 409, { error: 'You can only veto during a question' });
  }

  const vetoIds = [...(game.vetoIds || [])];
  if (!vetoIds.includes(gate.ident.player.id)) {
    vetoIds.push(gate.ident.player.id);
    await saveRoomState(sql, gate.code, 'answering', { ...game, vetoIds });
  }

  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, Number(body.afterMoo) || 0));
}

async function handleVetoResolve(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can decide' });

  const game = parseState(gate.room);
  if (!game || game.phase !== 'answering') {
    return json(res, 409, { error: 'Nothing to resolve right now' });
  }

  const decision = String(body.decision || '').toLowerCase();
  if (decision === 'keep') {
    await saveRoomState(sql, gate.code, 'answering', { ...game, vetoIds: [] });
    const room = await loadRoom(sql, gate.code);
    return json(res, 200, await snapshot(sql, room, gate.token, 0));
  }
  if (decision === 'skip') {
    const cleared = { ...game, vetoIds: [] };
    const result = await skipToNewPrompt(sql, gate.code, cleared);
    if (result.error) return json(res, result.status, { error: result.error });
    return json(res, 200, await snapshot(sql, result.room, gate.token, 0));
  }
  return json(res, 400, { error: 'Choose keep or skip' });
}

async function handleDispute(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  const game = parseState(gate.room);
  if (!game || game.phase !== 'reveal') {
    return json(res, 409, { error: 'Nothing to dispute right now' });
  }

  await saveRoomState(sql, gate.code, 'reveal', {
    ...game,
    disputed: true,
    holdReveal: true,
    disputedBy: gate.ident.you?.name || 'A cow',
  });
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, Number(body.afterMoo) || 0));
}

async function handleManualJudge(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can manually judge' });

  const game = parseState(gate.room);
  if (!game || game.phase !== 'judging') {
    return json(res, 409, { error: 'Manual judging is only available while the herd is judging' });
  }

  const players = await loadPlayers(sql, gate.code);
  const groups = groupsFromBody(body, players.map((p) => p.id));
  if (!groups) return json(res, 400, { error: 'Send the corrected groups' });

  const answers = await loadAnswers(sql, gate.code, game.round);
  if (answers.length < players.length) {
    return json(res, 409, { error: 'Still waiting on answers' });
  }

  const answerRows = players.map((player) => {
    const found = answers.find((row) => row.player_id === player.id);
    return { playerId: player.id, answer: found?.answer || '' };
  });

  const scored = scoreRound(players.map((p) => p.id), groups);
  const judged = { groups: scored.groups, judgedBy: 'manual' };
  const nextPlayers = applyScores(
    players.map((p) => ({ id: p.id, score: Number(p.score || 0) })),
    scored.scorers,
  );

  await finalizeJudgedRound(sql, gate.room, game, players, answerRows, judged, scored, nextPlayers);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleOverride(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can override' });

  const game = parseState(gate.room);
  if (!game || (game.phase !== 'reveal' && game.phase !== 'finished')) {
    return json(res, 409, { error: 'No results to override' });
  }

  const players = await loadPlayers(sql, gate.code);
  const groups = groupsFromBody(body, players.map((p) => p.id));
  if (!groups) return json(res, 400, { error: 'Send the corrected groups' });

  const result = await applyRoundGroups(sql, gate.room, game, players, game.round, groups);
  if (result.error) return json(res, result.status, { error: result.error });
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleNextQuestion(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can skip ahead' });

  let game = parseState(gate.room);
  if (!game || game.phase !== 'reveal') {
    return json(res, 409, { error: 'Nothing to advance right now' });
  }

  if (game.holdReveal || game.disputed) {
    const winnerId = game.winnerId || game.reveal?.winnerId || null;
    await saveRoomState(sql, gate.code, 'reveal', {
      ...game,
      phase: 'reveal',
      winnerId,
      disputed: false,
      holdReveal: false,
      disputedBy: null,
    });
    game = parseState(await loadRoom(sql, gate.code));
  }

  const players = await loadPlayers(sql, gate.code);
  const result = await advanceFromReveal(sql, await loadRoom(sql, gate.code), players);
  if (result.error) return json(res, result.status, { error: result.error });
  return json(res, 200, await snapshot(sql, result.room, gate.token, 0));
}

async function handleResume(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can resume' });

  const game = parseState(gate.room);
  if (!game || (game.phase !== 'reveal' && gate.room.status !== 'reveal')) {
    return json(res, 409, { error: 'Nothing to resume' });
  }

  const winnerId = game.winnerId || game.reveal?.winnerId || null;
  await saveRoomState(sql, gate.code, 'reveal', {
    ...game,
    phase: 'reveal',
    winnerId,
    disputed: false,
    holdReveal: false,
    disputedBy: null,
    revealStartedAt: new Date().toISOString(),
  });
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleEditRound(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can edit scoring' });

  const game = parseState(gate.room);
  if (!game) return json(res, 409, { error: 'No game to edit' });
  const roundN = Number(body.round);
  if (!Number.isInteger(roundN) || roundN < 1) {
    return json(res, 400, { error: 'Pick a round' });
  }

  const players = await loadPlayers(sql, gate.code);
  const groups = groupsFromBody(body, players.map((p) => p.id));
  if (!groups) return json(res, 400, { error: 'Send the corrected groups' });

  const result = await applyRoundGroups(sql, gate.room, game, players, roundN, groups);
  if (result.error) return json(res, result.status, { error: result.error });
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleEditScores(req, res, sql) {
  const body = readBody(req);
  const gate = await requireMember(sql, body);
  if (gate.error) return json(res, gate.status, { error: gate.error });
  if (gate.ident.role !== 'host') return json(res, 403, { error: 'Only the host can edit scores' });

  const game = parseState(gate.room);
  if (!game || gate.room.status === 'lobby') {
    return json(res, 409, { error: 'No game to edit' });
  }

  const players = await loadPlayers(sql, gate.code);
  const incoming = body.scores && typeof body.scores === 'object' ? body.scores : {};
  const scores = {};
  for (const player of players) {
    const raw = incoming[player.id];
    scores[player.id] = raw == null ? Number(player.score || 0) : Math.max(0, Math.floor(Number(raw) || 0));
  }

  let madCowId = game.madCowId || null;
  if (body.madCowId === null || body.madCowId === '') madCowId = null;
  else if (typeof body.madCowId === 'string' && players.some((p) => p.id === body.madCowId)) {
    madCowId = body.madCowId;
  }

  if (gate.room.game_id === 'ransom') {
    await writeBoard(sql, gate.code, players, scores, null);
    const room = await loadRoom(sql, gate.code);
    return json(res, 200, await snapshot(sql, room, gate.token, 0));
  }

  await writeBoard(sql, gate.code, players, scores, madCowId);
  const nextPlayers = players.map((p) => ({ id: p.id, score: scores[p.id] }));
  const goal = targetScoreFromGame(game, gate.room);
  const goalReachedOrder = goalReachedOrderFromHistory(
    players.map((player) => player.id),
    game.history,
    madCowId,
    goal,
  );
  const winner = findWinner(nextPlayers, madCowId, goal, goalReachedOrder);
  const nextState = {
    ...game,
    madCowId,
    winnerId: winner?.id || null,
    goalReachedOrder,
  };
  if (nextState.reveal) {
    nextState.reveal = {
      ...nextState.reveal,
      madCowId,
      scores,
      winnerId: winner?.id || null,
    };
  }

  let status = gate.room.status;
  if (game.phase === 'finished' && !winner) {
    nextState.phase = 'reveal';
    nextState.holdReveal = true;
    status = 'reveal';
  } else if ((game.phase === 'reveal' || game.phase === 'finished') && winner) {
    nextState.winnerId = winner.id;
  }

  await saveRoomState(sql, gate.code, status, nextState);
  const room = await loadRoom(sql, gate.code);
  return json(res, 200, await snapshot(sql, room, gate.token, 0));
}

async function handleState(req, res, sql) {
  const q = readQuery(req);
  if (q.testAccess === '1' || q.testAccess === 'true') {
    const admin = await herdAdminUser(req);
    return json(res, 200, { admin: Boolean(admin) });
  }
  const code = normalizeCode(q.code);
  const token = String(q.token || '');
  if (code.length !== CODE_LEN) return json(res, 400, { error: 'Enter a 4-letter room code' });

  await prune(sql);
  const room = await loadRoom(sql, code);
  if (!room) return json(res, 404, { error: 'No room with that code' });
  return json(res, 200, await snapshot(sql, room, token, q.afterMoo));
}

export default async function gamesHandler(req, res) {
  let sql;
  try {
    sql = getSql();
  } catch (e) {
    return json(res, 500, { error: e.message });
  }

  try {
    await ensureSchema(sql);
    if (req.method === 'GET') return await handleState(req, res, sql);
    if (req.method === 'POST') {
      const action = normalizeAction(readBody(req).action);
      if (action === 'create') return await handleCreate(req, res, sql);
      if (action === 'createTest') return await handleCreateTest(req, res, sql);
      if (action === 'join') return await handleJoin(req, res, sql);
      if (action === 'streamHost') return await handleStreamHost(req, res, sql);
      if (action === 'leave') return await handleLeave(req, res, sql);
      if (action === 'boot') return await handleBoot(req, res, sql);
      if (action === 'peek') return await handlePeek(req, res, sql);
      if (action === 'claim') return await handleClaim(req, res, sql);
      if (action === 'start') return await handleStart(req, res, sql);
      if (action === 'answer') return await handleAnswer(req, res, sql);
      if (action === 'moo') return await handleMoo(req, res, sql);
      if (action === 'again') return await handleAgain(req, res, sql);
      if (action === 'cancel') return await handleCancel(req, res, sql);
      if (action === 'exitTest') return await handleExitTest(req, res, sql);
      if (action === 'requestLateJoin') return await handleRequestLateJoin(req, res, sql);
      if (action === 'lateJoinStatus') return await handleLateJoinStatus(req, res, sql);
      if (action === 'cancelLateJoin') return await handleCancelLateJoin(req, res, sql);
      if (action === 'approveLateJoin') return await handleApproveLateJoin(req, res, sql);
      if (action === 'denyLateJoin') return await handleDenyLateJoin(req, res, sql);
      if (action === 'skip') return await handleSkip(req, res, sql);
      if (action === 'veto') return await handleVeto(req, res, sql);
      if (action === 'vetoResolve') return await handleVetoResolve(req, res, sql);
      if (action === 'dispute') return await handleDispute(req, res, sql);
      if (action === 'override') return await handleOverride(req, res, sql);
      if (action === 'manualJudge') return await handleManualJudge(req, res, sql);
      if (action === 'nextQuestion') return await handleNextQuestion(req, res, sql);
      if (action === 'resume') return await handleResume(req, res, sql);
      if (action === 'editRound') return await handleEditRound(req, res, sql);
      if (action === 'editScores') return await handleEditScores(req, res, sql);
      if (action === 'setOptions') return await handleSetOptions(req, res, sql);
      if (action === 'setCowLook') return await handleSetCowLook(req, res, sql);
      if (action === 'chat') return await handleChat(req, res, sql);
      if (action === 'submitNote') return await handleSubmitNote(req, res, sql);
      if (action === 'saveNote') return await handleSaveNote(req, res, sql);
      if (action === 'voteNote') return await handleVoteNote(req, res, sql);
      if (action === 'heartNote') return await handleHeartNote(req, res, sql);
      if (action === 'ransomNext') return await handleRansomNext(req, res, sql);
      if (action === 'ransomVoteOpen') return await handleRansomVoteOpen(req, res, sql);
      return json(res, 400, { error: 'Unknown action' });
    }
    return json(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    console.error('Games API error:', e);
    return json(res, 500, { error: 'Could not reach the barn', details: e.message });
  }
}
