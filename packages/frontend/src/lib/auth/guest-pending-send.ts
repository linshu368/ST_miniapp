/**
 * 游客聊满被拦下的那一句：登录会整页刷新（finishAuthNavigation），先存进 sessionStorage，
 * 刷新后回到同一个对话、确认已是账号时自动发出一次。只存这一句，取出即删；30 分钟没登录就作废。
 */
const KEY = 'st_guest_pending_send';
const MAX_AGE_MS = 30 * 60 * 1000;

interface PendingSend {
  characterId: string;
  sessionId: string | null;
  content: string;
  at: number;
}

export function savePendingGuestSend(input: Omit<PendingSend, 'at'>): void {
  if (!input.content.trim()) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ ...input, at: Date.now() }));
  } catch {
    /* 存不下就不自动发，草稿仍在输入框里 */
  }
}

export function takePendingGuestSend(characterId: string, sessionId: string | null): string | null {
  let pending: PendingSend | null = null;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    pending = JSON.parse(raw) as PendingSend;
    if (pending.characterId !== characterId) return null;
    sessionStorage.removeItem(KEY);
  } catch {
    return null;
  }
  if (Date.now() - pending.at > MAX_AGE_MS) return null;
  // 换了账号后对话 id 不变（认领/搬迁都保留原 id）；对不上说明不是同一个对话，不发。
  if (pending.sessionId && sessionId && pending.sessionId !== sessionId) return null;
  return typeof pending.content === 'string' && pending.content.trim() ? pending.content : null;
}
