import { chatEntryPath } from '@/lib/chat-entry';

export const CARD_MODS_PATH = '/creation/mods';
/** 自己做的都在这里 */
export const MY_CARD_MODS_PATH = `${CARD_MODS_PATH}?tab=mine`;
export const CREATED_CARD_MODS_PATH = '/creation?tab=created&made=mods';

/** 从哪段对话里来做 MOD 的：发布时能直接启用，做完回到那里。 */
export interface ModChat {
  sessionId: string;
  characterId: string;
}
export interface ModEditorEntry {
  chat?: ModChat | null;
  /** 服务端还没有这个 MOD，先给空白的编辑页 */
  fresh?: boolean;
  /** 默认只给当前这张卡用 */
  onlyThisCard?: boolean;
}

export function cardModEditorPath(id: string, entry: ModEditorEntry = {}): string {
  const params = new URLSearchParams();
  if (entry.fresh) params.set('new', '1');
  if (entry.chat) {
    params.set('session', entry.chat.sessionId);
    params.set('character', entry.chat.characterId);
  }
  if (entry.onlyThisCard) params.set('only', '1');
  const search = params.toString();
  return `${CARD_MODS_PATH}/${encodeURIComponent(id)}${search ? `?${search}` : ''}`;
}

export function readModEditorEntry(search: { get: (key: string) => string | null }) {
  const sessionId = search.get('session');
  const characterId = search.get('character');
  return {
    chat: sessionId && characterId ? { sessionId, characterId } : null,
    fresh: search.get('new') === '1',
    onlyThisCard: search.get('only') === '1',
  } satisfies ModEditorEntry;
}

/** 只在这次打开期间记着：从哪一页进的编辑页，回去时哪段对话要接着打开 MOD 弹层。 */
let origin: string | null = null;
let reopen: string | null = null;

export function rememberModOrigin(path: string): void {
  origin = path;
}
/** 刷新过编辑页就不记得原来的地址了，用地址里带的会话拼一个。 */
export function leaveModEditor(chat: ModChat | null): string {
  reopen = chat?.sessionId ?? null;
  if (origin) return origin;
  return chat ? chatEntryPath(chat.characterId, { sessionId: chat.sessionId }) : MY_CARD_MODS_PATH;
}
export const isModSheetWaiting = (sessionId: string | null) =>
  sessionId !== null && reopen === sessionId;
export function clearWaitingModSheet(): void {
  reopen = null;
}
