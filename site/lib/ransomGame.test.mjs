import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  dealWords,
  ransomCanHeart,
  ransomHeartScoreAdjust,
  ransomWriteHurryDue,
  ransomWaitingWriters,
  RANSOM_COMMON_WORD_SHARE,
  RANSOM_HEART_POINTS,
  RANSOM_WRITE_HURRY_MS,
  RANSOM_WORD_COUNT,
  scoreMatchup,
} from './ransomGame.mjs';

const common = new Set(
  JSON.parse(fs.readFileSync(new URL('./ransom-common-10k.json', import.meta.url), 'utf8'))
    .map((word) => String(word).toLowerCase()),
);

const bag = dealWords();
assert.equal(bag.length, RANSOM_WORD_COUNT);
const fromCommon = bag.filter((word) => common.has(String(word).toLowerCase())).length;
const expectedCommon = Math.round(RANSOM_WORD_COUNT * RANSOM_COMMON_WORD_SHARE);
assert.ok(fromCommon >= expectedCommon - 5);
assert.ok(new Set(bag.map((word) => String(word).toLowerCase())).size >= 100);

const voter = 'voter-1';
const authorA = 'author-a';
const authorB = 'author-b';
const heartGame = {
  phase: 'reveal',
  voteIndex: 0,
  round: 1,
  assignments: { [voter]: [0], [authorA]: [0], [authorB]: [0] },
  matchups: [{
    id: 'm1',
    playerIds: [authorA, authorB],
    votes: { [voter]: authorA },
    hearts: {},
    result: scoreMatchup({
      playerIds: [authorA, authorB],
      votes: { [voter]: authorA },
      hearts: {},
    }, 1),
  }],
};

assert.equal(ransomCanHeart(heartGame, voter, [voter, authorA, authorB]), true);
assert.equal(ransomCanHeart({ ...heartGame, phase: 'scoreboard' }, voter, [voter, authorA, authorB]), false);

heartGame.matchups[0].hearts = { [voter]: [authorB] };
const { result, adjust } = ransomHeartScoreAdjust(heartGame.matchups[0], 1);
assert.equal(result.bHearts, 1);
assert.equal(adjust[authorB], RANSOM_HEART_POINTS);

const writerId = 'writer-1';
const writeStarted = Date.now() - 160_000;
const writingGame = {
  phase: 'writing',
  round: 2,
  phaseStartedAt: new Date(writeStarted).toISOString(),
  phaseMs: 180_000,
  assignments: { [writerId]: [0] },
  matchups: [{
    id: 'w1',
    playerIds: [writerId, 'other'],
    notes: {},
    words: dealWords(),
  }],
};
const writers = [{ id: writerId, name: 'Pat' }, { id: 'other', name: 'Sam' }];
assert.deepEqual(ransomWaitingWriters(writingGame, writers), ['Pat']);
assert.equal(ransomWriteHurryDue(writingGame, writers, Date.now()), true);
assert.equal(
  ransomWriteHurryDue({ ...writingGame, writeHurryReady: true, writeHurryKey: '2' }, writers, Date.now()),
  false,
);
assert.equal(
  ransomWriteHurryDue(
    writingGame,
    writers,
    Date.parse(writingGame.phaseStartedAt) + writingGame.phaseMs - RANSOM_WRITE_HURRY_MS + 1000,
  ),
  true,
);

console.log('ransomGame tests passed');