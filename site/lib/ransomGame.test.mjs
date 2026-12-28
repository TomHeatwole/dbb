import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dealWords, RANSOM_COMMON_WORD_SHARE, RANSOM_WORD_COUNT } from './ransomGame.mjs';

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

console.log('ransomGame tests passed');