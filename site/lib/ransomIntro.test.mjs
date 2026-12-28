import assert from 'node:assert/strict';
import {
  fallbackRansomIntro,
  sanitizeRansomIntro,
} from './ransomIntro.mjs';

assert.equal(
  sanitizeRansomIntro('You get two notes. Finish both before time runs out.'),
  'You get two notes. Finish both before time runs out.',
);
assert.equal(sanitizeRansomIntro('Only one sentence.'), '');
assert.match(fallbackRansomIntro(180), /two ransom notes/i);
assert.match(fallbackRansomIntro(90), /90 seconds/);

console.log('ransomIntro tests passed');
