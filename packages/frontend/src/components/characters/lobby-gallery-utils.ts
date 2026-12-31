const NEIGHBOR_WINDOW = 4;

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
