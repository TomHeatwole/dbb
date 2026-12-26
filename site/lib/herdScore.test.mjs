import assert from 'node:assert/strict';
import { fallbackGroups, HERD_NO_ANSWER, isolateNoAnswerGroups } from './herdJudge.mjs';
import { applyScores, findWinner, replayHistory, scoreRound } from './herdScore.mjs';

const ids = ['a', 'b', 'c', 'd'];

{
  const result = scoreRound(ids, [['a', 'b', 'c'], ['d']]);
  assert.deepEqual(result.scorers.sort(), ['a', 'b', 'c']);
  assert.equal(result.madCowId, 'd');
}

{
  const result = scoreRound(ids, [['a', 'b'], ['c'], ['d']]);
  assert.deepEqual(result.scorers.sort(), ['a', 'b']);
  assert.equal(result.madCowId, null);
}

{
  const result = scoreRound(ids, [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(result.scorers, []);
  assert.equal(result.madCowId, null);
}

{
  const result = scoreRound(ids, [['a'], ['b'], ['c'], ['d']]);
  assert.deepEqual(result.scorers, []);
  assert.equal(result.madCowId, null);
}

{
  const result = scoreRound(ids, [['a', 'b', 'c', 'd']]);
  assert.deepEqual(result.scorers, []);
  assert.equal(result.madCowId, null);
}

{
  const players = applyScores(
    [
      { id: 'a', score: 7 },
      { id: 'b', score: 7 },
      { id: 'c', score: 2 },
    ],
    ['a', 'b'],
  );
  assert.equal(findWinner(players, null), null);
  assert.equal(findWinner(players, null, 8, ['a']), null);
  assert.equal(findWinner(players, null, 8, ['b']), null);
  assert.equal(findWinner(players, 'c'), null);
  const unique = applyScores(players, ['a']);
  assert.equal(findWinner(unique, null).id, 'a');
  assert.equal(findWinner(unique, 'a').id, 'b');
  assert.equal(findWinner(unique, 'b').id, 'a');
}

{
  const players = [{ id: 'a', score: 5 }, { id: 'b', score: 4 }];
  assert.equal(findWinner(players, null, 5).id, 'a');
  assert.equal(findWinner(players, null, 6), null);
}

{
  const players = [
    { id: 'a', score: 9 },
    { id: 'b', score: 8 },
    { id: 'c', score: 10 },
  ];
  assert.equal(findWinner(players, 'c', 8).id, 'a');
  assert.equal(findWinner([{ id: 'a', score: 9 }, { id: 'b', score: 9 }], null, 8), null);
}

{
  const replay = replayHistory(['a', 'b', 'c'], [
    { scorers: ['a', 'b'], roundMadCowId: 'c' },
    { skipped: true, scorers: ['a'] },
    { scorers: ['a'], roundMadCowId: null },
  ]);
  assert.equal(replay.scores.a, 2);
  assert.equal(replay.scores.b, 1);
  assert.equal(replay.scores.c, 0);
  assert.equal(replay.madCowId, 'c');
}

{
  const answers = [
    { playerId: 'a', answer: HERD_NO_ANSWER },
    { playerId: 'b', answer: HERD_NO_ANSWER },
    { playerId: 'c', answer: 'pickles' },
  ];
  const groups = fallbackGroups(answers);
  assert.equal(groups.length, 3);
  assert.deepEqual(isolateNoAnswerGroups([['a', 'b', 'c']], answers), [['a'], ['b'], ['c']]);
}

console.log('herdScore tests passed');
