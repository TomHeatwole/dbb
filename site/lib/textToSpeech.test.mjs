import assert from 'node:assert/strict';
import {
  applyDirection,
  gatewayErrorMessage,
  normalizeSpeechText,
  retryAfterMs,
  speechCacheKey,
  TTS_DEFAULT_VOICE,
} from './textToSpeech.mjs';

assert.equal(normalizeSpeechText('  Give   me  the money  '), 'Give me the money');
assert.equal(applyDirection('Hello there', 'deadpan hostage video'), '[deadpan hostage video] Hello there');
assert.equal(applyDirection('[whisper] Keep quiet', 'ignored'), '[whisper] Keep quiet');
assert.equal(
  speechCacheKey({
    model: 'fish-audio/s3-pro',
    voice: TTS_DEFAULT_VOICE,
    format: 'mp3',
    text: 'Hello',
  }),
  speechCacheKey({
    model: 'fish-audio/s3-pro',
    voice: TTS_DEFAULT_VOICE,
    format: 'mp3',
    text: 'Hello',
  }),
);

assert.equal(
  gatewayErrorMessage({ error: 'Rate limit exceeded for fish-audio/s3-pro' }),
  'Rate limit exceeded for fish-audio/s3-pro',
);
assert.equal(gatewayErrorMessage({ error: { message: 'Rate limit exceeded' } }), 'Rate limit exceeded');
assert.equal(retryAfterMs('12', ''), 12000);
assert.equal(retryAfterMs('', 'Retry after 12s. To request a higher limit'), 12000);

console.log('textToSpeech tests passed');
