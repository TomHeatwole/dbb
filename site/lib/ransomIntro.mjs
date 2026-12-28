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

export function ransomLeaders(players) {
  return [...(players || [])]
    .sort((a, b) => Number(b.score || 0) - Number(a.score || 0) || String(a.name || '').localeCompare(String(b.name || '')))
    .slice(0, 2)
    .map((player) => ({
      name: String(player.name || 'Player').trim() || 'Player',
      score: Number(player.score) || 0,
    }));
}

export function sanitizeRansomScoreboard(value) {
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
  return sentences.join(' ');
}

export function fallbackRansomScoreboard(leaders, { finished } = {}) {
  const top = Array.isArray(leaders) ? leaders.filter((row) => row?.name) : [];
  if (!top.length) return finished ? 'That is the final scoreboard.' : 'Here are the scores.';
  if (top.length === 1) {
    return finished
      ? `${top[0].name} finishes on top with ${top[0].score} points.`
      : `${top[0].name} leads with ${top[0].score} points.`;
  }
  if (top[0].score === top[1].score) {
    return `${top[0].name} and ${top[1].name} are tied at ${top[0].score} points.`;
  }
  return finished
    ? `${top[0].name} wins with ${top[0].score} points. ${top[1].name} is next with ${top[1].score}.`
    : `${top[0].name} leads with ${top[0].score} points. ${top[1].name} is second with ${top[1].score}.`;
}

export function sanitizeRansomVoteHurry(value) {
  const text = String(value || '')
    .replace(/\s+/g, ' ')
    .replace(/^["'\s]+|["'\s]+$/g, '')
    .trim();
  if (!text) return '';
  const sentence = text.split(/(?<=[.!?])\s+/).map((part) => part.trim()).filter(Boolean)[0] || text;
  const words = sentence.split(/\s+/).filter(Boolean);
  if (words.length > 14) return `${words.slice(0, 14).join(' ')}.`;
  return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}

export function fallbackRansomVoteHurry(waitingNames = []) {
  const names = (Array.isArray(waitingNames) ? waitingNames : []).filter(Boolean);
  const name = names.length
    ? names[crypto.randomInt(0, names.length)]
  : 'everyone';
  const lines = names.length
    ? [
      'Hurry up now.',
      "It's not that hard.",
      `Come on and vote now, ${name}.`,
      `Hurry up now, ${name}.`,
      `It's not that hard, ${name}.`,
      'Come on and vote already.',
    ]
    : [
      'Hurry up now.',
      "It's not that hard.",
      'Come on and vote already.',
    ];
  return lines[crypto.randomInt(0, lines.length)];
}

export const sanitizeRansomWriteHurry = sanitizeRansomVoteHurry;

export function fallbackRansomWriteHurry(waitingNames = []) {
  const names = (Array.isArray(waitingNames) ? waitingNames : []).filter(Boolean);
  const name = names.length
    ? names[crypto.randomInt(0, names.length)]
    : 'everyone';
  const lines = names.length
    ? [
      'Thirty seconds left. Get those notes in.',
      'Hurry up with your ransom notes.',
      "It's not that hard. Finish your notes.",
      `Come on, ${name}, get your notes in.`,
      `Hurry up now, ${name}.`,
      'Clock is ticking. Submit your notes.',
    ]
    : [
      'Thirty seconds left. Get those notes in.',
      'Hurry up with your ransom notes.',
      "It's not that hard. Finish your notes.",
    ];
  return lines[crypto.randomInt(0, lines.length)];
}

export async function generateRansomWriteHurry({ waitingNames = [] } = {}) {
  const waiting = (Array.isArray(waitingNames) ? waitingNames : []).filter(Boolean);
  const fallback = fallbackRansomWriteHurry(waiting);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return fallback;

  const nonce = crypto.randomBytes(4).toString('hex');
  const instruction = `You are the impatient TV host for a party game called Ransom.
Players are taking too long to finish their ransom notes. About thirty seconds remain.
Shout a short nudge out loud. Exactly one short sentence, under 14 words. Dry, blunt, game-show energy.
Examples: "Thirty seconds left. Get those notes in.", "Hurry up with your ransom notes.", "Come on, Pat, get your notes in."
If you use a player name, pick from the waiting list only. No quotes, no title.
Use slightly different wording every time. Nonce: ${nonce}.`;
  const user = waiting.length
    ? `Still waiting on notes from: ${waiting.join(', ')}.`
    : 'People are still writing their notes.';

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
            temperature: 1.25,
            maxOutputTokens: 48,
          },
        }),
      }, Math.min(GEMINI_TIMEOUT_MS, left));
      if (!res.ok) continue;
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
      const clean = sanitizeRansomWriteHurry(text);
      if (clean) return clean;
    } catch {
      // Try the next model, then fall back.
    }
  }
  return fallback;
}

export async function generateRansomVoteHurry({ waitingNames = [] } = {}) {
  const waiting = (Array.isArray(waitingNames) ? waitingNames : []).filter(Boolean);
  const fallback = fallbackRansomVoteHurry(waiting);
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return fallback;

  const nonce = crypto.randomBytes(4).toString('hex');
  const instruction = `You are the impatient TV host for a party game called Ransom.
Players are taking too long to vote. Shout a short nudge out loud.
Exactly one short sentence, under 12 words. Dry, blunt, game-show energy.
Examples of the vibe: "Hurry up now.", "It's not that hard.", "Come on and vote now, Pat."
If you use a player name, pick from the waiting list only. No quotes, no title.
Use slightly different wording every time. Nonce: ${nonce}.`;
  const user = waiting.length
    ? `Still waiting on votes from: ${waiting.join(', ')}.`
    : 'People are stalling on their votes.';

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
            temperature: 1.25,
            maxOutputTokens: 40,
          },
        }),
      }, Math.min(GEMINI_TIMEOUT_MS, left));
      if (!res.ok) continue;
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
      const clean = sanitizeRansomVoteHurry(text);
      if (clean) return clean;
    } catch {
      // Try the next model, then fall back.
    }
  }
  return fallback;
}

export async function generateRansomScoreboard({ leaders, finished } = {}) {
  const top = Array.isArray(leaders) ? leaders : [];
  const fallback = fallbackRansomScoreboard(top, { finished });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !top.length) return fallback;

  const nonce = crypto.randomBytes(4).toString('hex');
  const board = top.map((row, index) => `${index + 1}. ${row.name}: ${row.score}`).join('\n');
  const instruction = `You announce the Ransom party-game scoreboard out loud on the TV.
Read ONLY the top two players and their scores. Do not mention anyone else.
Keep it to 1 or 2 short sentences, under 35 words.
Sound like a game-show host. No title, no quotes, no bullet points.
Use a slightly different announcement style every time. Nonce: ${nonce}.`;
  const user = `${finished ? 'This is the final scoreboard.' : 'This is the round scoreboard.'}\nTop two:\n${board}\nAnnounce them now.`;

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
            temperature: 1.2,
            maxOutputTokens: 80,
          },
        }),
      }, Math.min(GEMINI_TIMEOUT_MS, left));
      if (!res.ok) continue;
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
      const clean = sanitizeRansomScoreboard(text);
      if (clean && top.every((row) => clean.toLowerCase().includes(String(row.name).toLowerCase()))) {
        return clean;
      }
    } catch {
      // Try the next model, then fall back.
    }
  }
  return fallback;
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
