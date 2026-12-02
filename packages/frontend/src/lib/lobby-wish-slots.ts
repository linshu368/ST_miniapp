/**
 * 大厅卡片流里「许个愿」卡的位置（用户 2026-12-02 定的规则）：
 * 第一张随机落在第 5～8 个格子，之后每隔 12～18 张角色卡随机再出一张。
 *
 * 种子按本次打开小程序固定（sessionStorage）：从对话返回大厅时位置不变，
 * 否则插入点一变，后面的卡整体错一格，现有的「回到原来位置」滚动恢复就会对不上。
 */

const SEED_KEY = 'st_miniapp_lobby_wish_seed';
const FIRST_SLOT = { min: 5, max: 8 };
const GAP = { min: 12, max: 18 };

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(next: () => number, range: { min: number; max: number }): number {
  return range.min + Math.floor(next() * (range.max - range.min + 1));
}

/** 返回「在第 i 张角色卡（从 0 数）前面插一张许愿卡」的 i；只插在还有角色卡跟在后面的位置。 */
export function lobbyWishSlots(seed: number, cardCount: number): Set<number> {
  const next = mulberry32(seed);
  const slots = new Set<number>();
  // 第 N 个格子出现 = 前面有 N-1 张角色卡。
  let before = pick(next, FIRST_SLOT) - 1;
  while (before < cardCount) {
    slots.add(before);
    before += pick(next, GAP);
  }
  return slots;
}

export function readLobbyWishSeed(): number {
  const fresh = () => Math.floor(Math.random() * 4294967296);
  if (typeof window === 'undefined') return fresh();
  try {
    const stored = Number(window.sessionStorage.getItem(SEED_KEY));
    if (Number.isInteger(stored) && stored > 0) return stored;
    const seed = fresh() || 1;
    window.sessionStorage.setItem(SEED_KEY, String(seed));
    return seed;
  } catch {
    return fresh();
  }
}
