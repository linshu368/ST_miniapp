// 把 Telegram initData 相关的「取值 & 发送」封装在此。
// 业务代码要给后端带身份，只调用这里。

let cachedRawInitData: string | undefined;

const TG_INIT_DATA_SESSION_KEY = 'st_tg_raw_init_data';

function canUseTelegramSessionCache(): boolean {
  const surface = process.env.NEXT_PUBLIC_APP_SURFACE;
  return surface !== 'web' && surface !== 'android';
}

function readSessionInitData(): string | undefined {
  if (!canUseTelegramSessionCache() || typeof window === 'undefined') return undefined;
  try {
    const stored = window.sessionStorage?.getItem(TG_INIT_DATA_SESSION_KEY);
    return typeof stored === 'string' && stored.trim() ? stored : undefined;
  } catch {
    return undefined;
  }
}

function writeSessionInitData(data: string): void {
  if (!canUseTelegramSessionCache() || typeof window === 'undefined') return;
  try {
    window.sessionStorage?.setItem(TG_INIT_DATA_SESSION_KEY, data);
  } catch {
    /* 隐私模式或受限 WebView 无法写 sessionStorage 时退回内存缓存。 */
  }
}

/** 获取原始 initData 字符串（未签名/已签名由 Telegram 客户端决定）。
 *  在非 Telegram 环境或 SDK 未 init 时返回 undefined（不抛错）。
 */
export function getRawInitData(): string | undefined {
  if (cachedRawInitData) return cachedRawInitData;

  // Web 独立端绝不复用存储中的 Telegram 凭据；仅 Telegram MiniApp 构建允许在同 tab
  // sessionStorage 兜底，避免 Android WebView 重载已剥离 hash 的子页后丢失签名。
  // The server remains the authority; never rebuild credentials from initDataUnsafe.
  if (typeof window !== 'undefined') {
    const host = window as Window & { Telegram?: { WebApp?: { initData?: unknown } } };
    const location = window.location;
    const candidates = [
      host.Telegram?.WebApp?.initData,
      new URLSearchParams((location?.hash ?? '').slice(1)).get('tgWebAppData'),
      new URLSearchParams(location?.search ?? '').get('tgWebAppData'),
    ];
    for (const data of candidates) {
      if (typeof data === 'string' && data.trim()) {
        cachedRawInitData = data;
        writeSessionInitData(data);
        return data;
      }
    }
    const restored = readSessionInitData();
    if (restored) {
      cachedRawInitData = restored;
      return restored;
    }
  }

  return undefined;
}

/** 统一放到 API 请求 header 的字段名。后端配套约定。 */
export const INIT_DATA_HEADER = 'X-Init-Data';
