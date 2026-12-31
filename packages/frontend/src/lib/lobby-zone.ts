import type { CharacterSummary } from '@miniapp/shared';

/** 大厅两个分区：纯文本卡在「角色」，大世界卡在「大世界」。搜索不分区。 */
export type LobbyZone = 'character' | 'world';

const ZONE_KEY = 'miniapp:lobby-zone:v1';
const WORLD_SEEN_KEY = 'miniapp:lobby-world-seen:v1';
const WORLD_CREATION_KEY = 'miniapp:world-creation-tried:v1';
// localStorage 用不了时（隐私模式等），至少在这次打开期间记得住
const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(key: string, value: string): void {
  memory.set(key, value);
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 存不下只影响下次打开停在哪个分区、「新」标多出现几次
  }
}

export function isWorldCard(card: Pick<CharacterSummary, 'card_format'>): boolean {
  return card.card_format === 'advanced';
}

export function readLobbyZone(): LobbyZone {
  return typeof window !== 'undefined' && read(ZONE_KEY) === 'world' ? 'world' : 'character';
}

export function rememberLobbyZone(zone: LobbyZone): void {
  write(ZONE_KEY, zone);
  if (zone === 'world') write(WORLD_SEEN_KEY, '1');
}

/** 「大世界」旁的 NEW 只提醒没进去过的人 */
export function hasSeenWorldZone(): boolean {
  return typeof window !== 'undefined' && read(WORLD_SEEN_KEY) === '1';
}

/** 创作页大世界卡的「新」标：点过一次导入或新建就不再出现 */
export function hasTriedWorldCreation(): boolean {
  return typeof window !== 'undefined' && read(WORLD_CREATION_KEY) === '1';
}

export function rememberWorldCreationTried(): void {
  write(WORLD_CREATION_KEY, '1');
}
