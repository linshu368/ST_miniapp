import { MAX_CONVERSATION_REASONING_LENGTH, type ChatMessage } from '@miniapp/shared';

export const MAX_LOCAL_THINKING_MESSAGES = 12;
export type MessageThinkingMap = Readonly<Record<string, string>>;

export function messageThinkingKey(message: Pick<ChatMessage, 'session_id' | 'id' | 'revision'>) {
  return `${message.session_id}:${message.id}:${message.revision}`;
}

/** Only the current page keeps thinking text. It never enters persisted message content. */
export function appendMessageThinking(
  messages: MessageThinkingMap,
  key: string,
  delta: string
): MessageThinkingMap {
  const previous = messages[key] ?? '';
  const next = (previous + delta).slice(0, MAX_CONVERSATION_REASONING_LENGTH);
  if (next === previous) return messages;
  const entries = Object.entries(messages).filter(([existing]) => existing !== key);
  return Object.fromEntries([...entries.slice(-(MAX_LOCAL_THINKING_MESSAGES - 1)), [key, next]]);
}

/** 出字后兜底重写：清掉这条回复已显示的思考过程 */
export function clearMessageThinking(
  messages: MessageThinkingMap,
  key: string
): MessageThinkingMap {
  if (!(key in messages)) return messages;
  return Object.fromEntries(Object.entries(messages).filter(([existing]) => existing !== key));
}

export function collectPersistedReasoning(
  messages: readonly ChatMessage[]
): Record<string, string> {
  const recovered: Record<string, string> = {};
  for (const message of messages) {
    if (message.reasoning) recovered[messageThinkingKey(message)] = message.reasoning;
  }
  return recovered;
}

export function mergeSessionThinking(
  persisted: Record<string, string>,
  thinkingState: { sessionId: string | null; messages: MessageThinkingMap },
  sessionId: string | null
): Record<string, string> {
  if (thinkingState.sessionId !== sessionId) return persisted;
  const liveEntries = Object.entries(thinkingState.messages);
  if (liveEntries.length === 0) return persisted;
  const merged: Record<string, string> = { ...persisted };
  for (const [key, text] of liveEntries) {
    if (text.length > (merged[key]?.length ?? 0)) merged[key] = text;
  }
  return merged;
}

/** 当前页只保留一个会话的思考文本：换了会话就从空开始 */
export function updateSessionThinking(
  current: { sessionId: string | null; messages: MessageThinkingMap },
  sessionId: string,
  update: (messages: MessageThinkingMap) => MessageThinkingMap
): { sessionId: string; messages: MessageThinkingMap } {
  return { sessionId, messages: update(current.sessionId === sessionId ? current.messages : {}) };
}

export type ThinkingDisclosurePhase = 'thinking' | 'settled';
export function thinkingDisclosurePhase(
  streaming: boolean,
  content: string
): ThinkingDisclosurePhase {
  return streaming && !content.trim() ? 'thinking' : 'settled';
}

export function thinkingDisclosureOpen(
  phase: ThinkingDisclosurePhase,
  manual: { phase: ThinkingDisclosurePhase; open: boolean } | null
): boolean {
  return manual?.phase === phase ? manual.open : phase === 'thinking';
}

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;
function browserStorage(): PreferenceStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Per-user device preference; only a boolean is stored, never any thinking text. */
export function readThinkingPreference(
  userScope: string,
  storage: PreferenceStorage | null = browserStorage()
): boolean {
  try {
    return storage?.getItem(`st.chat.thinking.v1:${userScope}`) !== 'off';
  } catch {
    return true;
  }
}

export function writeThinkingPreference(
  userScope: string,
  enabled: boolean,
  storage: PreferenceStorage | null = browserStorage()
): void {
  try {
    storage?.setItem(`st.chat.thinking.v1:${userScope}`, enabled ? 'on' : 'off');
  } catch {
    // The current page still works when WebView storage is unavailable.
  }
}

const modelThinkingKey = (userScope: string, modelId: string) =>
  `st.chat.thinking.v1:${userScope}:model:${modelId}`;

/**
 * 默认关思考的模型（目录 thinking_default_off）单独记开关，不看全局偏好：
 * 全局默认就是开，看不出是不是用户自己点的。只有专门为这个模型点开过才算开。
 * 没碰过返回 null，和自己点关（false）区分开：只有后者需要提示「关不掉」。
 */
export function readModelThinkingPreference(
  userScope: string,
  modelId: string,
  storage: PreferenceStorage | null = browserStorage()
): boolean | null {
  try {
    const value = storage?.getItem(modelThinkingKey(userScope, modelId));
    return value === 'on' ? true : value === 'off' ? false : null;
  } catch {
    return null;
  }
}

export function writeModelThinkingPreference(
  userScope: string,
  modelId: string,
  enabled: boolean,
  storage: PreferenceStorage | null = browserStorage()
): void {
  try {
    storage?.setItem(modelThinkingKey(userScope, modelId), enabled ? 'on' : 'off');
  } catch {
    // The current page still works when WebView storage is unavailable.
  }
}
