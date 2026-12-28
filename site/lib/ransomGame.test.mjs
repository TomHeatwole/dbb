import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  dealWords,
  ransomCanHeart,
  ransomHeartScoreAdjust,
  RANSOM_COMMON_WORD_SHARE,
  RANSOM_HEART_POINTS,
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

console.log('ransomGame tests passed');