/**
 * General Fish Audio text-to-speech through Vercel AI Gateway.
 * Combined onto /api/auth via ?tts=1 so Hobby stays under the function cap.
 *
 * GET  /api/tts
 * POST /api/tts { text, voice?, direction?, format? }
 */

import crypto from 'node:crypto';

export const TTS_MODEL = process.env.TTS_MODEL || 'fish-audio/s3-pro';
export const TTS_DEFAULT_VOICE = '933563129e564b19a115bedd57b7406a'; // Sarah
export const TTS_MAX_CHARS = 1000;
export const TTS_FORMATS = new Set(['mp3', 'wav']);

const GATEWAY_SPEECH_URL = 'https://ai-gateway.vercel.sh/v4/ai/speech-model';
const CACHE_LIMIT = 40;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX = 120;

const audioCache = new Map();
const rateBuckets = new Map();

function json(res, status, body) {
  res.setHeader('Cache-Control', 'private, no-store, no-cache, must-revalidate');
  return res.status(status).json(body);
}

function gatewayToken() {
  return process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || '';
}

function clientIp(req) {
  const forwarded = String(req.headers?.['x-forwarded-for'] || '')
    .split(',')[0]
    .trim();
  return forwarded || req.socket?.remoteAddress || 'unknown';
}

function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return {};
}

export function normalizeSpeechText(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function applyDirection(text, direction) {
  const cue = String(direction || '')
    .replace(/[\[\]]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cue) return text;
  if (/^\[[^\]]+\]/.test(text)) return text;
  return `[${cue}] ${text}`;
}

export function speechCacheKey({ model, voice, format, text }) {
  return crypto
    .createHash('sha256')
    .update(`${model}\n${voice}\n${format}\n${text}`)
    .digest('hex');
}

function cacheGet(key) {
  const hit = audioCache.get(key);
  if (!hit) return null;
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

function cacheSet(key, value) {
  if (audioCache.has(key)) audioCache.delete(key);
  audioCache.set(key, value);
  while (audioCache.size > CACHE_LIMIT) {
    const oldest = audioCache.keys().next().value;
    audioCache.delete(oldest);
  }
}

function allowRequest(ip) {
  const now = Date.now();
  const bucket = rateBuckets.get(ip) || [];
  const recent = bucket.filter((stamp) => now - stamp < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) {
    rateBuckets.set(ip, recent);
    return false;
  }
  recent.push(now);
  rateBuckets.set(ip, recent);
  return true;
}

function contentTypeFor(format) {
  return format === 'wav' ? 'audio/wav' : 'audio/mpeg';
}

function sendAudio(res, buffer, format, cached) {
  res.setHeader('Content-Type', contentTypeFor(format));
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-TTS-Cache', cached ? 'hit' : 'miss');
  if (typeof res.status === 'function') res.status(200);
  else res.statusCode = 200;
  if (typeof res.send === 'function') return res.send(buffer);
  return res.end(buffer);
}

export async function synthesizeSpeech({
  text,
  voice = TTS_DEFAULT_VOICE,
  format = 'mp3',
  model = TTS_MODEL,
} = {}) {
  const spoken = normalizeSpeechText(text);
  if (!spoken) {
    const error = new Error('Text is required');
    error.status = 400;
    throw error;
  }
  if (spoken.length > TTS_MAX_CHARS) {
    const error = new Error(`Text must be ${TTS_MAX_CHARS} characters or fewer`);
    error.status = 400;
    throw error;
  }
  if (!TTS_FORMATS.has(format)) {
    const error = new Error('Format must be mp3 or wav');
    error.status = 400;
    throw error;
  }

  const token = gatewayToken();
  if (!token) {
    const error = new Error('AI_GATEWAY_API_KEY is not configured');
    error.status = 503;
    throw error;
  }

  const key = speechCacheKey({ model, voice, format, text: spoken });
  const cached = cacheGet(key);
  if (cached) return { ...cached, cached: true };

  const response = await fetch(GATEWAY_SPEECH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'ai-gateway-protocol-version': '0.0.1',
      'ai-speech-model-specification-version': '4',
      'ai-model-id': model,
    },
    body: JSON.stringify({
      text: spoken,
      voice,
      outputFormat: format,
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      payload?.error?.message || payload?.message || payload?.error || 'Speech generation failed',
    );
    error.status = response.status === 429 ? 429 : response.status >= 500 ? 502 : 502;
    if (response.status === 401 || response.status === 403) error.status = 503;
    if (response.status === 402) error.status = 503;
    throw error;
  }
  if (!payload?.audio) {
    const error = new Error('Speech generation returned no audio');
    error.status = 502;
    throw error;
  }

  const result = {
    audio: Buffer.from(payload.audio, 'base64'),
    format,
    model,
    voice,
    warnings: Array.isArray(payload.warnings) ? payload.warnings : [],
    cached: false,
  };
  cacheSet(key, result);
  return result;
}

export default async function textToSpeechHandler(req, res) {
  if (req.method === 'GET') {
    return json(res, 200, {
      provider: 'fish-audio',
      model: TTS_MODEL,
      voice: TTS_DEFAULT_VOICE,
      formats: [...TTS_FORMATS],
      maxChars: TTS_MAX_CHARS,
      configured: Boolean(gatewayToken()),
    });
  }

  if (req.method !== 'POST') {
    return json(res, 405, { error: 'Method not allowed' });
  }

  if (!allowRequest(clientIp(req))) {
    return json(res, 429, { error: 'Too many speech requests. Try again in a few minutes.' });
  }

  const body = readBody(req);
  const format = String(body.format || 'mp3').toLowerCase();
  const voice = String(body.voice || TTS_DEFAULT_VOICE).trim() || TTS_DEFAULT_VOICE;
  const text = applyDirection(normalizeSpeechText(body.text), body.direction);

  try {
    const result = await synthesizeSpeech({ text, voice, format });
    return sendAudio(res, result.audio, result.format, result.cached);
  } catch (error) {
    return json(res, error.status || 500, { error: error.message || 'Speech generation failed' });
  }
}
