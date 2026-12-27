/**
 * Cluster Herd answers with the same Gemini models HwangAI uses.
 * Falls back to normalized exact-match grouping if the LLM is unavailable.
 */

const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.0-flash'];
const GEMINI_TIMEOUT_MS = 10_000;
const geminiUrlFor = (model) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

async function fetchWithTimeout(url, options, ms = GEMINI_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export const HERD_NO_ANSWER = 'No Answer';

export function normalizeAnswer(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isNoAnswer(value) {
  return normalizeAnswer(value) === normalizeAnswer(HERD_NO_ANSWER);
}

export function isolateNoAnswerGroups(groups, answers) {
  const noAnswerIds = new Set(
    (answers || []).filter((row) => isNoAnswer(row.answer)).map((row) => row.playerId),
  );
  if (!noAnswerIds.size) return groups;

  const placed = new Set();
  const out = [];
  for (const group of groups || []) {
    const soloNo = [];
    const rest = [];
    for (const id of group || []) {
      if (noAnswerIds.has(id)) soloNo.push(id);
      else rest.push(id);
    }
    soloNo.forEach((id) => {
      out.push([id]);
      placed.add(id);
    });
    if (rest.length) out.push(rest);
  }
  for (const id of noAnswerIds) {
    if (!placed.has(id)) out.push([id]);
  }
  return out;
}

export function fallbackGroups(answers) {
  const buckets = new Map();
  answers.forEach((row, index) => {
    if (isNoAnswer(row.answer)) {
      buckets.set(`__no_answer_${row.playerId}`, [row.playerId]);
      return;
    }
    const key = normalizeAnswer(row.answer) || `__blank_${index}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row.playerId);
  });
  return [...buckets.values()];
}

function parseJudgeJson(text) {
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

function groupsFromJudge(payload, answers) {
  const ids = answers.map((row) => row.playerId);
  const rawGroups = Array.isArray(payload?.groups) ? payload.groups : null;
  if (!rawGroups) return null;

  const used = new Set();
  const groups = [];
  for (const group of rawGroups) {
    const members = [];
    const list = Array.isArray(group?.members) ? group.members : Array.isArray(group) ? group : [];
    for (const item of list) {
      let playerId = null;
      if (typeof item === 'number' && answers[item - 1]) playerId = answers[item - 1].playerId;
      else if (typeof item === 'number' && answers[item]) playerId = answers[item].playerId;
      else if (typeof item === 'string' && ids.includes(item)) playerId = item;
      if (playerId && !used.has(playerId)) {
        used.add(playerId);
        members.push(playerId);
      }
    }
    if (members.length) groups.push(members);
  }
  for (const id of ids) {
    if (!used.has(id)) groups.push([id]);
  }
  return groups;
}

async function callGemini(prompt, answers) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const numbered = answers
    .map((row, i) => `${i + 1}. ${row.answer}`)
    .join('\n');

  const instruction = `You judge a party game called Herd. Players all saw the same prompt and tried to write the SAME answer as everyone else.
Group answers that mean the same thing for THIS prompt. Be reasonably generous with synonyms, spelling, plurals, and paraphrases.
"Car Tire" and "Tire" can match. "Invisibility" and "turning invisible" can match for a superpower prompt.
Do not group answers that are merely related. "Cat" and "Dog" are different. "Summer" and "Spring" are different.
Answers that are exactly "${HERD_NO_ANSWER}" (timed out with nothing typed) must each be in their own group of one. Never match "No Answer" to anything else, not even another "No Answer".
Every answer number must appear in exactly one group.
Adult, crude, or NSFW answers are allowed. Group them the same way as any other answers.
Return JSON only: {"groups":[{"label":"short label","members":[1,2]}]}`;

  const user = `Prompt: ${prompt}\n\nAnswers:\n${numbered}`;

  for (const model of GEMINI_MODELS) {
    try {
      const res = await fetchWithTimeout(`${geminiUrlFor(model)}?key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: instruction }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) continue;
      const data = await res.json();
      const text = data.candidates?.[0]?.content?.parts?.find((part) => part.text)?.text;
      const parsed = parseJudgeJson(text);
      const groups = groupsFromJudge(parsed, answers);
      if (groups) return groups;
    } catch {
      // try the next model
    }
  }
  return null;
}

export async function judgeAnswers(prompt, answers) {
  const llmGroups = await callGemini(prompt, answers);
  if (llmGroups) {
    return { groups: isolateNoAnswerGroups(llmGroups, answers), judgedBy: 'llm' };
  }
  return { groups: fallbackGroups(answers), judgedBy: 'fallback' };
}
