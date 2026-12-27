/**
 * AI cows for admin Test Mode on /games.
 * Answers try Gemini first, then a small canned fallback so a round can finish.
 */

import crypto from 'node:crypto';
import { COW_COLOR_COUNT, COW_GLASSES_COUNT, COW_HAIR_COUNT } from './herdCowLook.mjs';

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.0-flash'];
const GEMINI_TIMEOUT_MS = 6_000;
const geminiUrlFor = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

export const BOT_NAMES = [
  'Mabel',
  'Clover',
  'Bessie',
  'Daisy',
  'Buttercup',
  'Patches',
  'Mooana',
  'Sir Loin',
];

const CHAT_LINES = [
  'moo',
  'I know this one',
  'herd time',
  'wait for me',
  'same answer??',
  'that prompt is wild',
  'locking in',
  'no thoughts just cow',
];

const FALLBACK_ANSWERS = [
  'Pizza',
  'Tacos',
  'Coffee',
  'Beach',
  'Dog',
  'Cat',
  'Summer',
  'Rain',
  'Guitar',
  'Socks',
];

async function fetchWithTimeout(url, options, ms = GEMINI_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text) {
  if (!text) return null;
  const trimmed = String(text).trim().replace(/^```json\s*/i, '').replace(/```$/i, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

export function clampBotAnswer(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function pickBotNames(count, takenNames = []) {
  const taken = new Set((takenNames || []).map((name) => String(name || '').toLowerCase()));
  const names = [];
  for (const name of BOT_NAMES) {
    if (names.length >= count) break;
    if (taken.has(name.toLowerCase())) continue;
    names.push(name);
    taken.add(name.toLowerCase());
  }
  let n = 2;
  while (names.length < count) {
    const name = `Cow ${n}`;
    n += 1;
    if (taken.has(name.toLowerCase())) continue;
    names.push(name);
    taken.add(name.toLowerCase());
  }
  return names;
}

export function randomBotLook() {
  return {
    color: crypto.randomInt(0, COW_COLOR_COUNT),
    hair: crypto.randomInt(0, COW_HAIR_COUNT),
    glasses: crypto.randomInt(0, COW_GLASSES_COUNT),
  };
}

export function randomBotChat() {
  return CHAT_LINES[crypto.randomInt(0, CHAT_LINES.length)];
}

export function fallbackBotAnswers(prompt, count) {
  const seed = [...String(prompt || '')].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const herd = FALLBACK_ANSWERS[seed % FALLBACK_ANSWERS.length];
  const odd = FALLBACK_ANSWERS[(seed + 3) % FALLBACK_ANSWERS.length];
  return Array.from({ length: count }, (_, i) => (i === count - 1 && count > 2 ? odd : herd));
}

async function geminiBotAnswers(prompt, count) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || count < 1) return null;

  const instruction = `You are playing a party game called Herd. Everyone sees the same prompt and tries to write the SAME short answer as the rest of the herd.
Write one answer for each AI cow.
Return JSON only: {"answers":["..."]} with exactly ${count} strings.
Each answer must be 1 to 40 characters.
Make at least two answers the same or clearly synonymous so scoring can happen.
Keep the rest plausible for the prompt.
Adult, crude, or NSFW party-game answers are allowed when the prompt calls for them.`;

  const user = `Prompt: ${prompt}\nAI cows: ${count}`;

  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetchWithTimeout(`${geminiUrlFor(model)}?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: 0.8,
            maxOutputTokens: 512,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
      const parsed = parseJson(text);
      const answers = Array.isArray(parsed?.answers) ? parsed.answers.map(clampBotAnswer).filter(Boolean) : [];
      if (answers.length === count) return answers;
    } catch {
      // try the next model
    }
  }
  return null;
}

export async function generateBotAnswers(prompt, count) {
  const llm = await geminiBotAnswers(prompt, count);
  if (llm) return llm;
  return fallbackBotAnswers(prompt, count).map(clampBotAnswer);
}
