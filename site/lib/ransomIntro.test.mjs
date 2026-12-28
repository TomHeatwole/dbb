import assert from 'node:assert/strict';
import {
  fallbackRansomIntro,
  fallbackRansomScoreboard,
  fallbackRansomVoteHurry,
  fallbackRansomWriteHurry,
  sanitizeRansomIntro,
  sanitizeRansomScoreboard,
  sanitizeRansomVoteHurry,
  sanitizeRansomWriteHurry,
} from './ransomIntro.mjs';

assert.equal(
  sanitizeRansomIntro('You get two notes. Finish both before time runs out.'),
  'You get two notes. Finish both before time runs out.',
);
assert.equal(sanitizeRansomIntro('Only one sentence.'), '');
assert.match(fallbackRansomIntro(180), /two ransom notes/i);
assert.match(fallbackRansomIntro(90), /90 seconds/);
assert.equal(
  sanitizeRansomScoreboard('Clover leads with 600. Mabel is second with 200.'),
  'Clover leads with 600. Mabel is second with 200.',
);
assert.match(
  fallbackRansomScoreboard([{ name: 'Clover', score: 600 }, { name: 'Mabel', score: 200 }]),
  /Clover.*600.*Mabel.*200/,
);

assert.ok(fallbackRansomVoteHurry(['Pat']).length > 4);
assert.match(fallbackRansomVoteHurry(['Pat']), /Pat|Hurry|hard|vote|Come on/i);
assert.equal(sanitizeRansomVoteHurry('Hurry up now'), 'Hurry up now.');
assert.equal(sanitizeRansomVoteHurry('Come on, Pat.'), 'Come on, Pat.');

assert.ok(fallbackRansomWriteHurry(['Pat']).length > 4);
assert.match(fallbackRansomWriteHurry(['Pat']), /Pat|notes|Hurry|thirty|hard/i);
assert.equal(sanitizeRansomWriteHurry('Hurry up with your notes'), 'Hurry up with your notes.');

console.log('ransomIntro tests passed');
