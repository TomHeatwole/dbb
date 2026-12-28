/**
 * Ransom party-game rules: pairing, magazine words, notes, voting, scoring.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { fallbackRansomScoreboard, ransomLeaders } from './ransomIntro.mjs';

export const RANSOM_MIN_PLAYERS = 3;
export const RANSOM_ROUNDS = 3;
export const RANSOM_WORD_COUNT = 150;
export const RANSOM_MAX_PIECES = 15;
export const RANSOM_WRITE_MS = 180_000;
export const RANSOM_WRITE_SEC_DEFAULT = 180;
export const RANSOM_WRITE_SEC_MIN = 60;
export const RANSOM_WRITE_SEC_MAX = 300;
export const RANSOM_INTRO_MS = 40_000;
export const RANSOM_READ_MS = 90_000;
export const RANSOM_VOTE_MS = 30_000;
export const RANSOM_VOTE_HURRY_MS = 15_000;
export const RANSOM_WRITE_HURRY_MS = 30_000;
export const RANSOM_HEART_POINTS = 5;
export const RANSOM_REVEAL_MS = 11_000;
export const RANSOM_SCOREBOARD_MS = 10_000;
export const RANSOM_MASK_COUNT = 6;
export const RANSOM_COLOR_COUNT = 5;
export const RANSOM_OUTFIT_COUNT = 4;
export const DEFAULT_RANSOM_LOOK = { mask: 0, color: 0, outfit: 0 };

const PROMPTS = JSON.parse(
  fs.readFileSync(new URL('./ransom-prompts.json', import.meta.url), 'utf8'),
);
const WORDS = JSON.parse(
  fs.readFileSync(new URL('./ransom-words.json', import.meta.url), 'utf8'),
);
const COMMON_WORDS = JSON.parse(
  fs.readFileSync(new URL('./ransom-common-10k.json', import.meta.url), 'utf8'),
);

export const RANSOM_COMMON_WORD_SHARE = 0.6;

function unique(list) {
  return [...new Set((list || []).map((word) => String(word || '').trim()).filter(Boolean))];
}

const WORD_BANK = {
  glue: unique(WORDS.glue),
  adjectives: unique(WORDS.adjectives),
  nouns: unique(WORDS.nouns),
  verbs: unique(WORDS.verbs),
  funny: unique(WORDS.funny),
  nsfw: unique(WORDS.nsfw),
  suffixes: unique(WORDS.suffixes),
};

function shuffle(list) {
  const next = [...list];
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

function take(list, n) {
  return shuffle(list).slice(0, Math.min(n, list.length));
}

function wordKey(word) {
  return String(word || '').trim().toLowerCase();
}

function pickUniqueWords(pool, count, used) {
  const bag = [];
  if (!count || !pool?.length) return bag;
  for (const word of shuffle(pool)) {
    const clean = String(word || '').trim();
    const key = wordKey(clean);
    if (!key || used.has(key)) continue;
    used.add(key);
    bag.push(clean);
    if (bag.length >= count) break;
  }
  while (bag.length < count) {
    bag.push(pool[crypto.randomInt(0, pool.length)]);
  }
  return bag;
}

const MAGAZINE_SLOT_WEIGHTS = {
  glue: 32,
  adjectives: 34,
  nouns: 40,
  verbs: 20,
  funny: 16,
  nsfw: 8,
};

function magazineSlotCounts(targetCount) {
  const totalWeight = Object.values(MAGAZINE_SLOT_WEIGHTS).reduce((sum, n) => sum + n, 0);
  const keys = Object.keys(MAGAZINE_SLOT_WEIGHTS);
  const counts = Object.fromEntries(keys.map((key) => (
    [key, Math.floor((MAGAZINE_SLOT_WEIGHTS[key] * targetCount) / totalWeight)]
  )));
  let left = targetCount - keys.reduce((sum, key) => sum + counts[key], 0);
  const ranked = [...keys].sort((a, b) => {
    const remB = ((MAGAZINE_SLOT_WEIGHTS[b] * targetCount) / totalWeight) - counts[b];
    const remA = ((MAGAZINE_SLOT_WEIGHTS[a] * targetCount) / totalWeight) - counts[a];
    return remB - remA;
  });
  for (let i = 0; i < left; i += 1) {
    counts[ranked[i % ranked.length]] += 1;
  }
  return counts;
}

function dealMagazineWords(targetCount, used) {
  if (targetCount <= 0) return [];
  const slots = magazineSlotCounts(targetCount);
  const suffixes = dealSuffixes();
  const nounCount = Math.max(0, slots.nouns - suffixes.length);
  const bag = [
    ...pickUniqueWords(WORD_BANK.glue, slots.glue, used),
    ...pickUniqueWords(WORD_BANK.adjectives, slots.adjectives, used),
    ...pickUniqueWords(WORD_BANK.nouns, nounCount, used),
    ...pickUniqueWords(WORD_BANK.verbs, slots.verbs, used),
    ...pickUniqueWords(WORD_BANK.funny, slots.funny, used),
    ...pickUniqueWords(WORD_BANK.nsfw, slots.nsfw, used),
    ...suffixes.map((suffix) => {
      const key = wordKey(suffix);
      if (key) used.add(key);
      return suffix;
    }),
  ];
  const magazinePool = unique([
    ...WORD_BANK.glue,
    ...WORD_BANK.adjectives,
    ...WORD_BANK.nouns,
    ...WORD_BANK.verbs,
    ...WORD_BANK.funny,
    ...WORD_BANK.nsfw,
  ]);
  while (bag.length < targetCount && magazinePool.length) {
    const word = magazinePool[crypto.randomInt(0, magazinePool.length)];
    const key = wordKey(word);
    if (!used.has(key)) {
      used.add(key);
      bag.push(word);
      continue;
    }
    bag.push(word);
  }
  return shuffle(bag).slice(0, targetCount);
}

export function roundValue(round) {
  return Math.max(1, Number(round) || 1) * 100;
}

function dealSuffixes() {
  const roll = crypto.randomInt(0, 10);
  const count = roll < 3 ? 0 : roll < 7 ? 1 : roll < 9 ? 2 : 3;
  if (!count || !WORD_BANK.suffixes.length) return [];
  const picked = take(WORD_BANK.suffixes, count);
  if (picked.includes('s') && crypto.randomInt(0, 3) === 0) picked.push('s');
  return picked;
}

export function dealWords() {
  const used = new Set();
  const commonCount = Math.round(RANSOM_WORD_COUNT * RANSOM_COMMON_WORD_SHARE);
  const magazineCount = RANSOM_WORD_COUNT - commonCount;
  const common = pickUniqueWords(COMMON_WORDS, commonCount, used);
  const magazine = dealMagazineWords(magazineCount, used);
  const bag = [...common, ...magazine];
  while (bag.length < RANSOM_WORD_COUNT && COMMON_WORDS.length) {
    const word = COMMON_WORDS[crypto.randomInt(0, COMMON_WORDS.length)];
    bag.push(word);
  }
  return shuffle(bag).slice(0, RANSOM_WORD_COUNT);
}

function pickPrompts(used, count) {
  const unused = PROMPTS.map((_, idx) => idx).filter((idx) => !used.has(idx));
  const pool = unused.length >= count ? unused : PROMPTS.map((_, idx) => idx);
  return take(pool, count);
}

export function pairPlayers(playerIds) {
  const ids = shuffle(playerIds);
  return ids.map((id, index) => [id, ids[(index + 1) % ids.length]]);
}

export function clampRansomWriteSec(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return RANSOM_WRITE_SEC_DEFAULT;
  return Math.min(RANSOM_WRITE_SEC_MAX, Math.max(RANSOM_WRITE_SEC_MIN, n));
}

export function ransomWriteSec(game) {
  return clampRansomWriteSec(game?.options?.writeSec ?? game?.writeSec ?? RANSOM_WRITE_SEC_DEFAULT);
}

export function ransomWriteMs(game) {
  return ransomWriteSec(game) * 1000;
}

function fallbackIntroForGame(game) {
  const seconds = ransomWriteSec(game);
  const clock = seconds % 60 === 0
    ? `${seconds / 60} minute${seconds === 60 ? '' : 's'}`
    : `${seconds} seconds`;
  return `You get two ransom notes this round, and both have to be finished in ${clock}. Build each note from the magazine words, then the TV will read them before everyone votes.`;
}

export function startRansomIntro(prev = {}, introText = '') {
  const text = String(introText || '').trim();
  return {
    ...prev,
    phase: 'intro',
    introText: text,
    introReady: Boolean(text),
    round: 0,
    phaseStartedAt: new Date().toISOString(),
    phaseMs: RANSOM_INTRO_MS,
    voteOpen: false,
    winnerId: null,
    tvRead: Boolean(prev.tvRead),
  };
}

export function setRansomIntroText(game, introText) {
  if (!game || game.phase !== 'intro') return game;
  const text = String(introText || '').trim();
  if (!text) return game;
  return {
    ...game,
    introText: text,
    introReady: true,
  };
}

export function clearRansomScoreboardSpeech(game) {
  return {
    ...game,
    scoreboardText: '',
    scoreboardReady: false,
  };
}

export function setRansomScoreboardText(game, scoreboardText) {
  if (!game || (game.phase !== 'scoreboard' && game.phase !== 'finished')) return game;
  const text = String(scoreboardText || '').trim();
  if (!text) return game;
  return {
    ...game,
    scoreboardText: text,
    scoreboardReady: true,
    phaseStartedAt: game.phase === 'scoreboard' ? new Date().toISOString() : game.phaseStartedAt,
    phaseMs: game.phase === 'scoreboard' ? RANSOM_SCOREBOARD_MS : game.phaseMs,
  };
}

export function finishRansomIntro(game, players) {
  if (!game || game.phase !== 'intro') return game;
  return startRansomRound(players, game);
}

export function startRansomRound(players, prev = {}) {
  const ids = players.map((p) => p.id);
  const used = new Set(prev.usedPrompts || []);
  const pairs = pairPlayers(ids);
  const promptIdxs = pickPrompts(used, pairs.length);
  const matchups = pairs.map((playerIds, index) => {
    const promptIdx = promptIdxs[index];
    used.add(promptIdx);
    return {
      id: crypto.randomUUID(),
      prompt: PROMPTS[promptIdx],
      promptIdx,
      words: dealWords(),
      playerIds,
      notes: {},
      votes: {},
      hearts: {},
      heartsDone: {},
    };
  });
  const assignments = {};
  ids.forEach((id) => {
    assignments[id] = matchups
      .map((match, index) => (match.playerIds.includes(id) ? index : -1))
      .filter((index) => index >= 0);
  });
  const round = (Number(prev.round) || 0) + 1;
  return clearRansomWriteHurryFields(clearRansomVoteHurryFields({
    ...prev,
    phase: 'writing',
    round,
    totalRounds: RANSOM_ROUNDS,
    usedPrompts: [...used],
    matchups,
    assignments,
    voteIndex: 0,
    voteOpen: false,
    phaseStartedAt: new Date().toISOString(),
    phaseMs: ransomWriteMs(prev),
    history: prev.history || [],
    winnerId: null,
    tvRead: Boolean(prev.tvRead),
  }));
}

function clearRansomWriteHurryFields(game) {
  return {
    ...game,
    writeHurryKey: '',
    writeHurryText: '',
    writeHurryReady: false,
  };
}

function clearRansomVoteHurryFields(game) {
  return {
    ...game,
    voteHurryKey: '',
    voteHurryText: '',
    voteHurryReady: false,
  };
}

function beginVoting(next) {
  const opened = clearRansomVoteHurryFields({
    ...next,
    phase: 'voting',
    phaseStartedAt: new Date().toISOString(),
  });
  if (opened.tvRead) {
    opened.voteOpen = false;
    opened.phaseMs = RANSOM_READ_MS;
  } else {
    opened.voteOpen = true;
    opened.phaseMs = RANSOM_VOTE_MS;
  }
  return opened;
}

export function openRansomVote(game, now = Date.now()) {
  if (!game || game.phase !== 'voting' || game.voteOpen) return game;
  return clearRansomVoteHurryFields({
    ...game,
    voteOpen: true,
    phaseStartedAt: new Date(now).toISOString(),
    phaseMs: RANSOM_VOTE_MS,
  });
}

export function ransomWaitingVoters(game, players) {
  const match = game?.matchups?.[game.voteIndex];
  if (!match) return [];
  const seated = seatedRansomIds(game, (players || []).map((player) => player.id));
  const byId = Object.fromEntries((players || []).map((player) => [player.id, player]));
  return matchupVoters(match, seated)
    .filter((id) => !match.votes?.[id])
    .map((id) => String(byId[id]?.name || 'Player').trim() || 'Player');
}

export function ransomVoteHurryDue(game, players, now = Date.now()) {
  if (!game || game.phase !== 'voting' || !game.voteOpen) return false;
  const match = game.matchups?.[game.voteIndex];
  if (!match) return false;
  if (game.voteHurryReady && game.voteHurryKey === match.id) return false;
  if (!ransomWaitingVoters(game, players).length) return false;
  const started = Date.parse(game.phaseStartedAt || '');
  if (!Number.isFinite(started)) return false;
  return now >= started + RANSOM_VOTE_HURRY_MS;
}

export function setRansomVoteHurry(game, text, matchId) {
  if (!game || game.phase !== 'voting') return game;
  const line = String(text || '').trim();
  if (!line) return game;
  return {
    ...game,
    voteHurryKey: String(matchId || ''),
    voteHurryText: line,
    voteHurryReady: true,
  };
}

export function ransomWaitingWriters(game, players) {
  if (!game || game.phase !== 'writing') return [];
  const seated = seatedRansomIds(game, (players || []).map((player) => player.id));
  const byId = Object.fromEntries((players || []).map((player) => [player.id, player]));
  const waiting = new Set();
  (game.matchups || []).forEach((match) => {
    (match.playerIds || []).forEach((id) => {
      if (!seated.includes(id)) return;
      if (!noteIsSubmitted(match.notes?.[id])) waiting.add(id);
    });
  });
  return [...waiting].map((id) => String(byId[id]?.name || 'Player').trim() || 'Player');
}

export function ransomWriteHurryDue(game, players, now = Date.now()) {
  if (!game || game.phase !== 'writing') return false;
  const roundKey = String(game.round || 0);
  if (game.writeHurryReady && game.writeHurryKey === roundKey) return false;
  const ids = (players || []).map((player) => player.id);
  if (allNotesIn(game, ids)) return false;
  if (!ransomWaitingWriters(game, players).length) return false;
  const started = Date.parse(game.phaseStartedAt || '');
  const ms = Number(game.phaseMs || ransomWriteMs(game));
  if (!Number.isFinite(started) || ms <= 0) return false;
  const remaining = started + ms - now;
  return remaining <= RANSOM_WRITE_HURRY_MS && remaining > 0;
}

export function setRansomWriteHurry(game, text, roundKey) {
  if (!game || game.phase !== 'writing') return game;
  const line = String(text || '').trim();
  if (!line) return game;
  return {
    ...game,
    writeHurryKey: String(roundKey || game.round || 0),
    writeHurryText: line,
    writeHurryReady: true,
  };
}

export function ransomCanHeart(game, youId, playerIds) {
  if (!game || !youId) return false;
  const match = game.matchups?.[game.voteIndex];
  if (!match) return false;
  const seated = seatedRansomIds(game, playerIds);
  if (!matchupVoters(match, seated).includes(youId)) return false;
  if (!match.votes?.[youId]) return false;
  if (game.phase === 'voting') return Boolean(game.voteOpen);
  if (game.phase === 'reveal') return true;
  return false;
}

export function ransomHeartScoreAdjust(match, round) {
  if (!match?.result?.delta) return { result: match?.result || null, adjust: null };
  const oldDelta = match.result.delta;
  const result = scoreMatchup(match, round);
  const adjust = {};
  const ids = new Set([...Object.keys(oldDelta), ...Object.keys(result.delta || {})]);
  ids.forEach((id) => {
    const delta = Number(result.delta?.[id] || 0) - Number(oldDelta[id] || 0);
    if (delta) adjust[id] = delta;
  });
  return { result, adjust: Object.keys(adjust).length ? adjust : null };
}

function wordCounts(words) {
  const counts = new Map();
  (words || []).forEach((word) => {
    counts.set(word, (counts.get(word) || 0) + 1);
  });
  return counts;
}

export function noteIsSubmitted(note) {
  return Boolean(note?.submittedAt);
}

export function normalizeNote(raw, matchup, { draft = false } = {}) {
  const piecesIn = Array.isArray(raw?.pieces) ? raw.pieces : Array.isArray(raw) ? raw : [];
  const available = wordCounts(matchup?.words);
  const used = new Map();
  const pieces = [];
  for (const piece of piecesIn) {
    if (pieces.length >= RANSOM_MAX_PIECES) break;
    const word = String(piece?.word || '').trim();
    if (!word) continue;
    const nextUsed = (used.get(word) || 0) + 1;
    if (nextUsed > (available.get(word) || 0)) continue;
    used.set(word, nextUsed);
    const x = Math.max(0, Math.min(92, Number(piece.x) || 0));
    const y = Math.max(0, Math.min(88, Number(piece.y) || 0));
    const r = Math.max(-18, Math.min(18, Number(piece.r) || 0));
    pieces.push({
      id: String(piece.id || crypto.randomUUID()),
      word,
      x,
      y,
      r,
    });
  }
  if (draft) return { pieces };
  return { pieces, submittedAt: new Date().toISOString() };
}

function ransomWordWidthPct(word) {
  return Math.min(46, 9 + String(word || '').length * 2.7);
}

function nextRansomSlot(pieces, word) {
  const width = ransomWordWidthPct(word);
  if (!pieces.length) return { x: 6, y: 8 };
  const last = pieces[pieces.length - 1];
  let x = last.x + ransomWordWidthPct(last.word) + 2.4;
  let y = last.y;
  if (x + width > 94) {
    x = 6;
    y = last.y + 16;
  }
  return { x, y: Math.min(78, y) };
}

export function makeBotNote(words) {
  const pool = shuffle(words || []);
  const count = 4 + crypto.randomInt(0, 6);
  const pieces = [];
  pool.slice(0, count).forEach((word) => {
    const slot = nextRansomSlot(pieces, word);
    pieces.push({
      id: crypto.randomUUID(),
      word,
      x: slot.x,
      y: slot.y,
      r: crypto.randomInt(-10, 11),
    });
  });
  return { pieces, submittedAt: new Date().toISOString() };
}

export function matchupVoters(matchup, playerIds) {
  const authors = new Set(matchup?.playerIds || []);
  return (playerIds || []).filter((id) => !authors.has(id));
}

export function seatedRansomIds(game, playerIds) {
  return (playerIds || []).filter((id) => (game.assignments?.[id] || []).length > 0);
}

export function allNotesIn(game, playerIds) {
  return (game.matchups || []).every((match) =>
    (match.playerIds || []).every((id) => noteIsSubmitted(match.notes?.[id])),
  ) && seatedRansomIds(game, playerIds).every((id) => (game.assignments?.[id] || []).length === 2);
}

export function allVotesIn(game, playerIds) {
  const match = game.matchups?.[game.voteIndex];
  if (!match) return true;
  const voters = matchupVoters(match, seatedRansomIds(game, playerIds));
  return voters.every((id) => match.votes?.[id]);
}

export function heartCounts(match) {
  const [a, b] = match?.playerIds || [];
  let aHearts = 0;
  let bHearts = 0;
  Object.values(match?.hearts || {}).forEach((ids) => {
    (Array.isArray(ids) ? ids : []).forEach((id) => {
      if (id === a) aHearts += 1;
      if (id === b) bHearts += 1;
    });
  });
  return { aHearts, bHearts };
}

export function scoreMatchup(match, round) {
  const [a, b] = match.playerIds || [];
  const votes = Object.values(match.votes || {});
  const aVotes = votes.filter((id) => id === a).length;
  const bVotes = votes.filter((id) => id === b).length;
  const { aHearts, bHearts } = heartCounts(match);
  const value = roundValue(round);
  const delta = {
    [a]: aVotes * value + aHearts * RANSOM_HEART_POINTS,
    [b]: bVotes * value + bHearts * RANSOM_HEART_POINTS,
  };
  let winnerId = null;
  if (aVotes > bVotes) {
    winnerId = a;
    delta[a] += value;
  } else if (bVotes > aVotes) {
    winnerId = b;
    delta[b] += value;
  } else if (aVotes || bVotes) {
    delta[a] += Math.round(value / 2);
    delta[b] += Math.round(value / 2);
  }
  return { aVotes, bVotes, aHearts, bHearts, winnerId, delta, value };
}

export function applyScoreDelta(players, delta) {
  return players.map((player) => ({
    ...player,
    score: Number(player.score || 0) + Number(delta?.[player.id] || 0),
  }));
}

function publicNote(note, { hideWords } = {}) {
  if (!note) return null;
  if (hideWords) return { submitted: noteIsSubmitted(note) };
  return { pieces: note.pieces || [], submitted: noteIsSubmitted(note) };
}

export function publicRansomView(game, ident, players) {
  if (!game || !game.phase || game.phase === 'lobby') {
    return {
      totalRounds: RANSOM_ROUNDS,
      promptCount: PROMPTS.length,
      writeSec: ransomWriteSec(game),
    };
  }
  if (game.phase === 'intro') {
    return {
      totalRounds: game.totalRounds || RANSOM_ROUNDS,
      promptCount: PROMPTS.length,
      writeSec: ransomWriteSec(game),
      introText: String(game.introText || '').trim(),
      introReady: Boolean(game.introReady && game.introText),
      phaseStartedAt: game.phaseStartedAt || null,
      phaseMs: game.phaseMs || RANSOM_INTRO_MS,
    };
  }
  const youId = ident?.you?.id || null;
  const playerIds = players.map((p) => p.id);
  const writing = game.phase === 'writing';
  const voteMatch = game.matchups?.[game.voteIndex] || null;
  const myMatchIndexes = youId ? (game.assignments?.[youId] || []) : [];
  const myMatchups = myMatchIndexes.map((index) => {
    const match = game.matchups[index];
    const note = match?.notes?.[youId] || null;
    const submitted = noteIsSubmitted(note);
    return {
      id: match.id,
      index,
      prompt: match.prompt,
      words: writing ? match.words : undefined,
      submitted,
      note: note ? { pieces: note.pieces || [], submitted } : null,
    };
  });
  const currentWrite = myMatchups.find((match) => !match.submitted) || myMatchups[myMatchups.length - 1] || null;
  const reveal = game.phase === 'reveal' || game.phase === 'scoreboard' || game.phase === 'finished';
  const showNotes = game.phase === 'voting' || reveal;

  return {
    totalRounds: game.totalRounds || RANSOM_ROUNDS,
    promptCount: PROMPTS.length,
    phaseStartedAt: game.phaseStartedAt || null,
    phaseMs: game.phaseMs || null,
    voteOpen: game.phase === 'voting' ? Boolean(game.voteOpen) : false,
    voteIndex: Number(game.voteIndex) || 0,
    matchupCount: (game.matchups || []).length,
    myMatchups,
    currentWrite,
    submittedCount: (game.matchups || []).reduce(
      (sum, match) => sum + (match.playerIds || []).filter((id) => noteIsSubmitted(match.notes?.[id])).length,
      0,
    ),
    neededCount: (game.matchups || []).length * 2,
    voteMatch: voteMatch && showNotes
      ? {
        id: voteMatch.id,
        prompt: voteMatch.prompt,
        playerIds: voteMatch.playerIds,
        notes: Object.fromEntries(
          (voteMatch.playerIds || []).map((id) => [id, publicNote(voteMatch.notes?.[id])]),
        ),
        votes: reveal ? voteMatch.votes || {} : undefined,
        hearts: reveal ? voteMatch.hearts || {} : undefined,
        result: reveal ? voteMatch.result || scoreMatchup(voteMatch, game.round) : undefined,
        canVote: Boolean(
          game.phase === 'voting'
          && game.voteOpen
          && youId
          && matchupVoters(voteMatch, seatedRansomIds(game, playerIds)).includes(youId)
          && !voteMatch.votes?.[youId],
        ),
        canHeart: ransomCanHeart(game, youId, playerIds),
        yourVote: youId ? voteMatch.votes?.[youId] || null : null,
        yourHearts: youId ? (voteMatch.hearts?.[youId] || []) : [],
        voteCount: game.phase === 'voting' || reveal
          ? matchupVoters(voteMatch, seatedRansomIds(game, playerIds)).filter((id) => voteMatch.votes?.[id]).length
          : 0,
        voterCount: matchupVoters(voteMatch, seatedRansomIds(game, playerIds)).length,
        waitingOn: game.phase === 'voting'
          ? matchupVoters(voteMatch, seatedRansomIds(game, playerIds)).filter((id) => !voteMatch.votes?.[id]).length
          : 0,
      }
      : null,
    winnerId: game.winnerId || null,
    scoreboardText: game.phase === 'scoreboard' || game.phase === 'finished'
      ? String(game.scoreboardText || '').trim()
      : '',
    scoreboardReady: Boolean(
      (game.phase === 'scoreboard' || game.phase === 'finished')
      && game.scoreboardReady
      && game.scoreboardText,
    ),
    voteHurryText: game.phase === 'voting'
      && game.voteOpen
      && game.voteHurryReady
      && game.voteHurryKey === voteMatch?.id
      ? String(game.voteHurryText || '').trim()
      : '',
    voteHurryReady: Boolean(
      game.phase === 'voting'
      && game.voteOpen
      && game.voteHurryReady
      && game.voteHurryKey === voteMatch?.id
      && game.voteHurryText,
    ),
    writeHurryText: game.phase === 'writing'
      && game.writeHurryReady
      && game.writeHurryKey === String(game.round || 0)
      ? String(game.writeHurryText || '').trim()
      : '',
    writeHurryReady: Boolean(
      game.phase === 'writing'
      && game.writeHurryReady
      && game.writeHurryKey === String(game.round || 0)
      && game.writeHurryText,
    ),
  };
}

export function findRansomWinner(players) {
  const ranked = [...players].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
  if (!ranked.length) return null;
  if (ranked[1] && Number(ranked[0].score || 0) === Number(ranked[1].score || 0)) return null;
  return ranked[0];
}

export function tickDeadlines(game, players, now = Date.now()) {
  if (!game || game.phase === 'lobby' || game.phase === 'finished') return game;
  const started = Date.parse(game.phaseStartedAt || '');
  if (!Number.isFinite(started)) return game;
  if (game.phase === 'intro') {
    if (!game.introReady && now >= started + 8_000) {
      return setRansomIntroText(game, fallbackIntroForGame(game));
    }
    if (now < started + Number(game.phaseMs || RANSOM_INTRO_MS)) return game;
    return finishRansomIntro(game, players);
  }
  if (game.phase === 'scoreboard' && !game.scoreboardReady) {
    if (now >= started + 8_000) {
      return setRansomScoreboardText(
        game,
        fallbackRansomScoreboard(ransomLeaders(players), { finished: false }),
      );
    }
    return game;
  }
  if (game.phase === 'voting' && !game.voteOpen) {
    if (now < started + Number(game.phaseMs || RANSOM_READ_MS)) return game;
    return openRansomVote(game, now);
  }
  const due = started + Number(game.phaseMs || 0);
  if (now < due) return game;
  return advancePhase(game, players, { timedOut: true });
}

export function advancePhase(game, players, { timedOut } = {}) {
  const playerIds = players.map((p) => p.id);
  const next = { ...game, matchups: (game.matchups || []).map((match) => ({
    ...match,
    notes: { ...match.notes },
    votes: { ...match.votes },
    hearts: { ...(match.hearts || {}) },
    heartsDone: { ...(match.heartsDone || {}) },
  })) };

  if (next.phase === 'intro') {
    return finishRansomIntro(next, players);
  }

  if (next.phase === 'writing') {
    if (timedOut) {
      next.matchups.forEach((match) => {
        (match.playerIds || []).forEach((id) => {
          if (!noteIsSubmitted(match.notes[id])) {
            match.notes[id] = normalizeNote(match.notes[id] || { pieces: [] }, match);
          }
        });
      });
    }
    if (!allNotesIn(next, playerIds) && !timedOut) return game;
    next.voteIndex = 0;
    return beginVoting(next);
  }

  if (next.phase === 'voting') {
    const match = next.matchups[next.voteIndex];
    if (!match) {
      next.phase = 'scoreboard';
      next.phaseStartedAt = new Date().toISOString();
      next.phaseMs = RANSOM_SCOREBOARD_MS;
      next.scoreboardText = '';
      next.scoreboardReady = false;
      return next;
    }
    if (timedOut) {
      matchupVoters(match, playerIds).forEach((id) => {
        if (!match.votes[id]) {
          match.votes[id] = match.playerIds[crypto.randomInt(0, match.playerIds.length)];
        }
      });
    }
    if (!allVotesIn(next, playerIds) && !timedOut) return game;
    match.result = scoreMatchup(match, next.round);
    next.phase = 'reveal';
    next.phaseStartedAt = new Date().toISOString();
    next.phaseMs = RANSOM_REVEAL_MS;
    next.pendingDelta = match.result.delta;
    return next;
  }

  if (next.phase === 'reveal') {
    next.pendingDelta = null;
    if (next.voteIndex + 1 < next.matchups.length) {
      next.voteIndex += 1;
      return beginVoting(next);
    }
    next.phase = 'scoreboard';
    next.phaseStartedAt = new Date().toISOString();
    next.phaseMs = RANSOM_SCOREBOARD_MS;
    next.scoreboardText = '';
    next.scoreboardReady = false;
    return next;
  }

  if (next.phase === 'scoreboard') {
    if (next.round >= (next.totalRounds || RANSOM_ROUNDS)) {
      const winner = findRansomWinner(players);
      next.phase = 'finished';
      next.winnerId = winner?.id || null;
      next.phaseStartedAt = new Date().toISOString();
      next.phaseMs = 0;
      next.scoreboardText = '';
      next.scoreboardReady = false;
      return next;
    }
    return startRansomRound(players, next);
  }

  return next;
}

export function tickBots(game, players, now = Date.now()) {
  if (!game?.testMode) return game;
  const started = Date.parse(game.phaseStartedAt || '');
  const elapsed = Number.isFinite(started) ? now - started : 0;
  const next = {
    ...game,
    matchups: (game.matchups || []).map((match) => ({
      ...match,
      notes: { ...match.notes },
      votes: { ...match.votes },
      hearts: { ...(match.hearts || {}) },
      heartsDone: { ...(match.heartsDone || {}) },
    })),
  };
  const bots = players.filter((p) => p.is_bot || p.isBot);

  if (next.phase === 'writing' && elapsed >= 1800) {
    next.matchups.forEach((match) => {
      (match.playerIds || []).forEach((id) => {
        const bot = bots.find((p) => p.id === id);
        if (bot && !noteIsSubmitted(match.notes[id])) match.notes[id] = makeBotNote(match.words);
      });
    });
  }

  if (next.phase === 'voting' && next.voteOpen && elapsed >= 8_000) {
    const match = next.matchups[next.voteIndex];
    if (match) {
      matchupVoters(match, players.map((p) => p.id)).forEach((id) => {
        const bot = bots.find((p) => p.id === id);
        if (bot && !match.votes[id]) {
          match.votes[id] = match.playerIds[crypto.randomInt(0, match.playerIds.length)];
        }
        if (bot && match.votes[id] && !match.hearts?.[id]) {
          const liked = (match.playerIds || []).filter(() => crypto.randomInt(0, 2) === 1);
          match.hearts = { ...(match.hearts || {}), [id]: liked };
        }
      });
    }
  }

  return next;
}

function clampLookIndex(value, count) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ((Math.floor(n) % count) + count) % count;
}

export function parseRansomLook(source) {
  const raw = source && typeof source === 'object' ? source : {};
  return {
    mask: clampLookIndex(raw.mask, RANSOM_MASK_COUNT),
    color: clampLookIndex(raw.color, RANSOM_COLOR_COUNT),
    outfit: clampLookIndex(raw.outfit, RANSOM_OUTFIT_COUNT),
  };
}

export function ransomLookFromBody(body) {
  if (body?.look && typeof body.look === 'object') return parseRansomLook(body.look);
  if (body?.cowLook && typeof body.cowLook === 'object') return parseRansomLook(body.cowLook);
  return parseRansomLook({
    mask: body?.mask,
    color: body?.color,
    outfit: body?.outfit,
  });
}

export function ransomLookFromRow(row) {
  if (!row) return { ...DEFAULT_RANSOM_LOOK };
  const raw = row.cow_look ?? row.cowLook ?? row.look;
  if (raw && typeof raw === 'object') return parseRansomLook(raw);
  if (typeof raw === 'string') {
    try {
      return parseRansomLook(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_RANSOM_LOOK };
    }
  }
  return { ...DEFAULT_RANSOM_LOOK };
}

export function randomRansomLook() {
  return {
    mask: crypto.randomInt(0, RANSOM_MASK_COUNT),
    color: crypto.randomInt(0, RANSOM_COLOR_COUNT),
    outfit: crypto.randomInt(0, RANSOM_OUTFIT_COUNT),
  };
}
