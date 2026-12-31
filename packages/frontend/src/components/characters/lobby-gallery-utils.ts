const NEIGHBOR_WINDOW = 4;

// 命中打分:数字越大越精确,0 = 不命中
// 顺序:name 完整匹配 > name 开头 > name 包含 > tag 完整 > tag 包含 > author > description
export function scoreMatch(
  c: { name: string; personality_tags: string[]; author_name: string; description: string },
  needle: string
): number {
  // 防御:任一字段在真后端可能为空 / undefined
  const name = (c.name ?? '').toLowerCase();
  const author = (c.author_name ?? '').toLowerCase();
  const desc = (c.description ?? '').toLowerCase();
  const tags = (c.personality_tags ?? []).map((t) => (t ?? '').toLowerCase());

  if (name && name === needle) return 100;
  if (name && name.startsWith(needle)) return 80;
  if (name && name.includes(needle)) return 60;
  if (tags.some((t) => t && t === needle)) return 50;
  if (tags.some((t) => t && t.includes(needle))) return 40;
  if (author && author.includes(needle)) return 30;
  if (desc && desc.includes(needle)) return 20;
  return 0;
}

export function findLobbyCardElement(characterId: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const cards = document.querySelectorAll<HTMLElement>('[data-lobby-character-id]');
  for (const card of cards) {
    if (card.dataset.lobbyCharacterId === characterId) return card;
  }
  return null;
}

export function clampScrollY(scrollY: number): number {
  if (typeof window === 'undefined') return scrollY;
  const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  return Math.min(Math.max(0, scrollY), maxScroll);
}

export function neighborIds(ids: string[], anchorId: string): string[] {
  const index = ids.indexOf(anchorId);
  if (index < 0) return [];
  const neighbors: string[] = [];
  for (let offset = 1; offset <= NEIGHBOR_WINDOW; offset += 1) {
    const before = ids[index - offset];
    const after = ids[index + offset];
    if (before) neighbors.push(before);
    if (after) neighbors.push(after);
  }
  return neighbors;
}

export function experiencedCharacterIds(
  sessions: readonly { message_count: number; character_id: string }[]
) {
  return new Set(
    sessions.filter((item) => item.message_count > 0).map((item) => item.character_id)
  );
}
