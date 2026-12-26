/** Herd player cow cosmetics (indices validated server-side). */

export const COW_COLOR_COUNT = 5;
export const COW_HAIR_COUNT = 4;
export const COW_GLASSES_COUNT = 4;

export const DEFAULT_COW_LOOK = { color: 0, hair: 0, glasses: 0 };

function clampIndex(value, count) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return ((Math.floor(n) % count) + count) % count;
}

export function parseCowLook(source) {
  const raw = source && typeof source === 'object' ? source : {};
  return {
    color: clampIndex(raw.color, COW_COLOR_COUNT),
    hair: clampIndex(raw.hair, COW_HAIR_COUNT),
    glasses: clampIndex(raw.glasses, COW_GLASSES_COUNT),
  };
}

export function cowLookFromBody(body) {
  if (body?.cowLook && typeof body.cowLook === 'object') {
    return parseCowLook(body.cowLook);
  }
  return parseCowLook({
    color: body?.cowColor,
    hair: body?.cowHair,
    glasses: body?.cowGlasses,
  });
}

export function cowLookFromRow(row) {
  if (!row) return { ...DEFAULT_COW_LOOK };
  const raw = row.cow_look ?? row.cowLook;
  if (raw && typeof raw === 'object') return parseCowLook(raw);
  if (typeof raw === 'string') {
    try {
      return parseCowLook(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_COW_LOOK };
    }
  }
  return { ...DEFAULT_COW_LOOK };
}