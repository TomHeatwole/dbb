import assert from 'node:assert/strict';
import {
  applyDirection,
  normalizeSpeechText,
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

console.log('textToSpeech tests passed');
