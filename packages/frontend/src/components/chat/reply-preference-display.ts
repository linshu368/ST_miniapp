export type ReplyDetailsDefaultOpen = Readonly<Record<'status' | 'memory' | 'choice', boolean>>;

export const DEFAULT_REPLY_DETAILS_OPEN: ReplyDetailsDefaultOpen = {
  status: true,
  memory: false,
  choice: true,
};

const DETAILS_OPEN_STORAGE_KEY = 'st.chat.reply-details-default-open.v1';
const GUIDE_SEEN_STORAGE_KEY = 'st.chat.reply-preference-guide-seen.v1';

type ReplyPreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;

function getLocalStorage(): ReplyPreferenceStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 成功持久化后才展示，避免存储不可用时每次进入聊天页都重复提示。 */
export function claimReplyPreferenceGuide(
  storage: ReplyPreferenceStorage | null = getLocalStorage()
): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(GUIDE_SEEN_STORAGE_KEY) === '1') return false;
    storage.setItem(GUIDE_SEEN_STORAGE_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

const STYLE_EXPLAIN_AUTO_STORAGE_KEY = 'st.chat.reply-style-explain-auto.v1';
/** 新设备前几次打开「自定义」时自动展开回复风格的说明 */
const STYLE_EXPLAIN_AUTO_TIMES = 2;

/**
 * 页面挂载时、领取上面的引导之后调用一次，只在没记过时写入。
 * 新旧设备靠引导判断：这次才领到引导的是新设备，从 0 开始数；引导早领过的是老设备，直接记满，
 * 老用户不会因为这次上线突然被展开说明。
 */
export function initReplyStyleExplainAuto(
  isNewDevice: boolean,
  storage: ReplyPreferenceStorage | null = getLocalStorage()
): void {
  if (!storage) return;
  try {
    if (storage.getItem(STYLE_EXPLAIN_AUTO_STORAGE_KEY) !== null) return;
    storage.setItem(
      STYLE_EXPLAIN_AUTO_STORAGE_KEY,
      String(isNewDevice ? 0 : STYLE_EXPLAIN_AUTO_TIMES)
    );
  } catch {
    // 存储不可用时不自动展开，下面的领取也会返回 false。
  }
}

/** 每次打开「自定义」调用：还没满两次就记一次并返回 true（这次自动展开说明）。 */
export function claimReplyStyleExplainAuto(
  storage: ReplyPreferenceStorage | null = getLocalStorage()
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(STYLE_EXPLAIN_AUTO_STORAGE_KEY);
    if (raw === null) return false;
    const used = Number(raw);
    if (!Number.isInteger(used) || used < 0 || used >= STYLE_EXPLAIN_AUTO_TIMES) return false;
    storage.setItem(STYLE_EXPLAIN_AUTO_STORAGE_KEY, String(used + 1));
    return true;
  } catch {
    return false;
  }
}

/** 纯展示偏好，不参与模型规则或服务端配置。 */
export function readReplyDetailsDefaultOpen(): ReplyDetailsDefaultOpen {
  if (typeof window === 'undefined') return DEFAULT_REPLY_DETAILS_OPEN;
  try {
    const raw = window.localStorage.getItem(DETAILS_OPEN_STORAGE_KEY);
    if (!raw) return DEFAULT_REPLY_DETAILS_OPEN;
    const stored: unknown = JSON.parse(raw);
    if (!stored || typeof stored !== 'object') return DEFAULT_REPLY_DETAILS_OPEN;
    const value = stored as Partial<Record<'status' | 'memory' | 'choice', unknown>>;
    return {
      status: typeof value.status === 'boolean' ? value.status : DEFAULT_REPLY_DETAILS_OPEN.status,
      memory: typeof value.memory === 'boolean' ? value.memory : DEFAULT_REPLY_DETAILS_OPEN.memory,
      choice: typeof value.choice === 'boolean' ? value.choice : DEFAULT_REPLY_DETAILS_OPEN.choice,
    };
  } catch {
    return DEFAULT_REPLY_DETAILS_OPEN;
  }
}

export function writeReplyDetailsDefaultOpen(value: ReplyDetailsDefaultOpen): void {
  try {
    window.localStorage.setItem(DETAILS_OPEN_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // WebView 隐私模式或存储配额满时，当前页面内的展示状态仍可继续使用。
  }
}
