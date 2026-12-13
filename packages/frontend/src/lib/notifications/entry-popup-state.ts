import {
  ENTRY_NOTIFICATION_HISTORY_LIMIT,
  ENTRY_NOTIFICATION_UNREAD_LIMIT,
  RETURNING_USER_MIN_ACCOUNT_AGE_MS,
  type EntryNotificationDigestData,
  type NotificationItem,
} from '@miniapp/shared';

const VISIT_SESSION_PREFIX = 'st_entry_visit_session:v1:';
const VISIT_STATE_PREFIX = 'st_entry_visit_state:v1:';
const RETURNING_LATCH_PREFIX = 'st_entry_returning_latch:v1:';
const SEEN_STATE_PREFIX = 'st_entry_notice_seen:v1:';
const MAX_DISMISSED_IDS = 50;

export interface AccountVisitRecord {
  visits: number;
  lastSessionId: string;
  launchAtMs: number;
}

export interface EntryNoticeSeenState {
  dismissedIds: string[];
  watermarkMs: number;
}

export interface EntryPopupSelection {
  unread: NotificationItem[];
  history: NotificationItem[];
}

function safeGet(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function safeSet(storage: Storage | undefined, key: string, value: string): void {
  try {
    storage?.setItem(key, value);
  } catch {
    /* 隐私模式或空间已满时静默降级，仍由服务端已读表兜底。 */
  }
}

function defaultLocalStorage(): Storage | undefined {
  return typeof window === 'undefined' ? undefined : window.localStorage;
}

function defaultSessionStorage(): Storage | undefined {
  return typeof window === 'undefined' ? undefined : window.sessionStorage;
}

function parseVisitRecord(raw: string | null): AccountVisitRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AccountVisitRecord>;
    if (
      typeof parsed.visits === 'number' &&
      Number.isFinite(parsed.visits) &&
      parsed.visits >= 1 &&
      typeof parsed.lastSessionId === 'string' &&
      parsed.lastSessionId.length > 0 &&
      typeof parsed.launchAtMs === 'number' &&
      Number.isFinite(parsed.launchAtMs)
    ) {
      return {
        visits: Math.floor(parsed.visits),
        lastSessionId: parsed.lastSessionId,
        launchAtMs: parsed.launchAtMs,
      };
    }
  } catch {
    /* ignore malformed cache */
  }
  return null;
}

/**
 * 按账号记录访问次数：同一次会话（sessionStorage 未清空）内刷新页面或切路由不会重复计数，
 * 下次重新进入 APP 时 sessionStorage 重置，visits 自动 +1，第 2 次起即识别为老用户。
 */
export function recordAccountVisit(
  scope: string,
  nowMs: number = Date.now(),
  local: Storage | undefined = defaultLocalStorage(),
  session: Storage | undefined = defaultSessionStorage()
): AccountVisitRecord {
  const sessionKey = `${VISIT_SESSION_PREFIX}${scope}`;
  const stateKey = `${VISIT_STATE_PREFIX}${scope}`;
  const existingSession = safeGet(session, sessionKey);
  const stored = parseVisitRecord(safeGet(local, stateKey));

  if (existingSession && stored && stored.lastSessionId === existingSession) {
    return stored;
  }

  const sessionId = existingSession ?? `s_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;
  const nextVisits = stored
    ? stored.lastSessionId === sessionId
      ? stored.visits
      : stored.visits + 1
    : 1;
  const next: AccountVisitRecord = {
    visits: nextVisits,
    lastSessionId: sessionId,
    launchAtMs: nowMs,
  };
  safeSet(session, sessionKey, sessionId);
  safeSet(local, stateKey, JSON.stringify(next));
  return next;
}

/**
 * 判定当前这次进入是否为「老用户」：
 * 1) 本机第 2 次及以上进入该账号（第二次还来的就是老用户）；
 * 2) 或账号创建时间早于 10 分钟（兼容换设备 / 清缓存 / 本功能刚上线时的存量老用户）。
 * 结果按本次会话锁存，避免新用户首次停留超过 10 分钟时中途突然弹窗。
 */
export function isReturningUserForLaunch(
  scope: string,
  accountCreatedAt: string,
  nowMs: number = Date.now(),
  local: Storage | undefined = defaultLocalStorage(),
  session: Storage | undefined = defaultSessionStorage()
): boolean {
  const latchKey = `${RETURNING_LATCH_PREFIX}${scope}`;
  const latched = safeGet(session, latchKey);
  if (latched === '1') return true;
  if (latched === '0') return false;

  const visit = recordAccountVisit(scope, nowMs, local, session);
  const createdMs = Date.parse(accountCreatedAt);
  const isOlderAccount =
    Number.isFinite(createdMs) && visit.launchAtMs - createdMs >= RETURNING_USER_MIN_ACCOUNT_AGE_MS;
  const returning = visit.visits >= 2 || isOlderAccount;
  safeSet(session, latchKey, returning ? '1' : '0');
  return returning;
}

export function readEntryNoticeSeenState(
  scope: string,
  local: Storage | undefined = defaultLocalStorage()
): EntryNoticeSeenState {
  const raw = safeGet(local, `${SEEN_STATE_PREFIX}${scope}`);
  if (!raw) return { dismissedIds: [], watermarkMs: 0 };
  try {
    const parsed = JSON.parse(raw) as Partial<EntryNoticeSeenState>;
    const dismissedIds = Array.isArray(parsed.dismissedIds)
      ? parsed.dismissedIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const watermarkMs =
      typeof parsed.watermarkMs === 'number' && Number.isFinite(parsed.watermarkMs)
        ? parsed.watermarkMs
        : 0;
    return { dismissedIds: dismissedIds.slice(0, MAX_DISMISSED_IDS), watermarkMs };
  } catch {
    return { dismissedIds: [], watermarkMs: 0 };
  }
}

export function itemTimestampMs(
  item: Pick<NotificationItem, 'published_at' | 'created_at'>
): number {
  const published = Date.parse(item.published_at);
  if (Number.isFinite(published)) return published;
  const created = Date.parse(item.created_at);
  return Number.isFinite(created) ? created : 0;
}

/**
 * 结合服务端已读表 + 本地容错水位线决定是否弹出以及展示内容：
 * - 无未读直接返回 null；
 * - 只有存在比上次已弹水位线更新的未读消息时才触发，避免第 4+ 条旧未读下次反复弹窗；
 * - 直接呈现最多前 3 条未读，其余（第 4+ 条未读 + 近期已读）收进折叠往期区。
 */
export function selectEntryPopupContent(
  digest: EntryNotificationDigestData,
  seen: EntryNoticeSeenState
): EntryPopupSelection | null {
  const dismissedSet = new Set(seen.dismissedIds);
  const pendingUnread = digest.unread.filter((item) => !item.is_read && !dismissedSet.has(item.id));
  if (pendingUnread.length === 0) return null;

  const hasFreshUnread =
    seen.watermarkMs <= 0 || pendingUnread.some((item) => itemTimestampMs(item) > seen.watermarkMs);
  if (!hasFreshUnread) return null;

  const shownUnread = pendingUnread.slice(0, ENTRY_NOTIFICATION_UNREAD_LIMIT);
  const shownIds = new Set(shownUnread.map((item) => item.id));
  const locallyDismissedFromUnread = digest.unread
    .filter((item) => dismissedSet.has(item.id) && !shownIds.has(item.id))
    .map((item) => ({ ...item, is_read: true }));
  const history = [
    ...locallyDismissedFromUnread,
    ...digest.history.filter((item) => !shownIds.has(item.id)),
  ].slice(0, ENTRY_NOTIFICATION_HISTORY_LIMIT);

  return { unread: shownUnread, history };
}

/**
 * 关闭弹窗时写入本地兜底记录：
 * - dismissedIds：本次实际呈现给用户并标已读的消息 id；
 * - watermarkMs：本次已弹未读里的最新时间，防止旧积压消息下次重复弹窗。
 */
export function recordEntryPopupDismissed(
  scope: string,
  shownUnread: NotificationItem[],
  extraMarkedIds: string[] = [],
  local: Storage | undefined = defaultLocalStorage()
): EntryNoticeSeenState {
  const current = readEntryNoticeSeenState(scope, local);
  const maxShownMs = shownUnread.reduce(
    (max, item) => Math.max(max, itemTimestampMs(item)),
    current.watermarkMs
  );
  const mergedIds = [
    ...shownUnread.map((item) => item.id),
    ...extraMarkedIds,
    ...current.dismissedIds,
  ];
  const deduped = [...new Set(mergedIds)].slice(0, MAX_DISMISSED_IDS);
  const next: EntryNoticeSeenState = {
    dismissedIds: deduped,
    watermarkMs: maxShownMs,
  };
  safeSet(local, `${SEEN_STATE_PREFIX}${scope}`, JSON.stringify(next));
  return next;
}
