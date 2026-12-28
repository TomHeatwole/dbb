/**
 * Fresh two-sentence Ransom rules blurb for the TV host.
 * Uses the same Gemini key as Herd. Falls back to a short default if the LLM is down.
 */

import crypto from 'node:crypto';

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.0-flash'];
const GEMINI_TIMEOUT_MS = 5_000;
const GEMINI_BUDGET_MS = 7_000;
const geminiUrlFor = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

export const RANSOM_INTRO_FALLBACK =
  'You get two ransom notes this round, and both have to be finished before the timer runs out. Build each note from the magazine words, then the TV will read them before everyone votes.';

async function fetchWithTimeout(url, options, ms = GEMINI_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function sanitizeRansomIntro(value) {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .trim();
  if (!text) return '';
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .slice(0, 2);
  if (sentences.length < 2) return '';
  return sentences.join(' ');
}

export function fallbackRansomIntro(writeSec = 180) {
  const seconds = Math.max(30, Math.round(Number(writeSec) || 180));
  const clock = seconds % 60 === 0 ? `${seconds / 60} minute${seconds === 60 ? '' : 's'}` : `${seconds} seconds`;
  return `You get two ransom notes this round, and both have to be finished in ${clock}. Build each note from the magazine words, then the TV will read them before everyone votes.`;
}

export async function generateRansomIntro({ writeSec = 180 } = {}) {
  const fallback = fallbackRansomIntro(writeSec);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return fallback;

  const seconds = Math.max(30, Math.round(Number(writeSec) || 180));
  const nonce = crypto.randomBytes(4).toString('hex');
  const instruction = `You write a two-sentence spoken intro for a party game called Ransom.
The TV host will read it out loud when the game starts.
Rules you must cover: each player writes TWO ransom notes in the allotted time; they use magazine-style words; then the TV reads the notes and people vote.
Keep it really short: exactly 2 sentences, under 45 words total.
Sound like a game-show host. No title, no quotes, no bullet points.
Vary the wording every time. Nonce: ${nonce}.`;
  const user = `The writing timer is ${seconds} seconds for both notes. Write the two sentences now.`;

  const deadline = Date.now() + GEMINI_BUDGET_MS;
  for (const model of GEMINI_MODELS) {
    const left = deadline - Date.now();
    if (left < 800) break;
    try {
      const res = await fetchWithTimeout(`${geminiUrlFor(model)}?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: 1.15,
            maxOutputTokens: 120,
          },
        }),
      }, Math.min(GEMINI_TIMEOUT_MS, left));
      if (!res.ok) continue;
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
      const clean = sanitizeRansomIntro(text);
      if (clean) return clean;
    } catch {
      // Try the next model, then fall back.
    }
  }
  return fallback;
}
