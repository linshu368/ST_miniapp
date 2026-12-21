import { parseTelegramUser } from '@/lib/telegram/user';

const STORAGE_KEY = 'st_tg_cookie_uid';

/** 公共多租户托管后缀不能作为同站（eTLD+1）边界，浏览器按 PSL 视为跨站。 */
const SHARED_PUBLIC_SUFFIXES = new Set([
  'vercel.app',
  'railway.app',
  'up.railway.app',
  'pages.dev',
  'netlify.app',
  'workers.dev',
  'github.io',
  'cloudfront.net',
]);

type CookieMode = 'unknown' | 'ready' | 'disabled';

let cookieMode: CookieMode = 'unknown';
let readyTelegramUid: string | null = null;

function isIpLiteral(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':');
}

function readStoredUid(): string | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  } catch {
    return null;
  }
}

function writeStoredUid(uid: string | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (uid) localStorage.setItem(STORAGE_KEY, uid);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* 隐私模式或受限 WebView 禁用 storage 时仅保留内存态。 */
  }
}

/**
 * 判断前端页面与后端 API 是否满足同站 HTTPS Cookie 条件（__Host-st_session 为 Secure + SameSite=Lax）。
 * - 同域名、直接父子域（如 stmini.new.tg ↔ api.stmini.new.tg）或同注册域（app.themijing.com ↔ api.themijing.com）返回 true；
 * - 非 HTTPS、IP、localhost、不同域或共享多租户后缀（*.vercel.app / *.up.railway.app）一律返回 false。
 */
export function isSameSiteApiOrigin(pageOrigin: string, apiUrl: string): boolean {
  try {
    const page = new URL(pageOrigin);
    const api = new URL(apiUrl);
    if (page.protocol !== 'https:' || api.protocol !== 'https:') return false;
    const a = page.hostname.toLowerCase();
    const b = api.hostname.toLowerCase();
    if (!a || !b || isIpLiteral(a) || isIpLiteral(b)) return false;
    if (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)) return true;

    const aParts = a.split('.');
    const bParts = b.split('.');
    if (aParts.length < 2 || bParts.length < 2) return false;
    const parent2 = aParts.slice(-2).join('.');
    if (parent2 !== bParts.slice(-2).join('.')) return false;
    if (SHARED_PUBLIC_SUFFIXES.has(parent2)) return false;
    const parent3 = aParts.length >= 3 && bParts.length >= 3 ? aParts.slice(-3).join('.') : '';
    if (parent3 && parent3 === bParts.slice(-3).join('.') && SHARED_PUBLIC_SUFFIXES.has(parent3)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getTelegramUserId(rawInitData: string | null | undefined): string | null {
  if (!rawInitData) return null;
  const id = parseTelegramUser(rawInitData).id;
  return id ? String(id) : null;
}

/** 是否允许在当前页面通过 POST /api/auth/telegram/miniapp-session 建立同站 Cookie。 */
export function canExchangeTelegramCookie(
  rawInitData: string | null | undefined,
  apiUrl: string
): boolean {
  if (typeof window === 'undefined' || !rawInitData || cookieMode === 'disabled') return false;
  if (!isSameSiteApiOrigin(window.location.origin, apiUrl)) return false;
  return Boolean(getTelegramUserId(rawInitData));
}

/**
 * 是否允许当前 GET 请求省略 X-Init-Data 与自定义头、改用同站 __Host-st_session Cookie 走 CORS Simple Request。
 * 必须校验当前 initData 的 TG 用户 ID 与已确认 Cookie 的归属一致，防止 WebView 切号串号。
 */
export function canUseTelegramCookieGet(
  rawInitData: string | null | undefined,
  apiUrl: string
): boolean {
  if (!canExchangeTelegramCookie(rawInitData, apiUrl)) return false;
  const uid = getTelegramUserId(rawInitData);
  if (!uid) return false;
  if (cookieMode === 'ready') return readyTelegramUid === uid;
  return readStoredUid() === uid;
}

export function markTelegramCookieReady(tgUserId: string): void {
  cookieMode = 'ready';
  readyTelegramUid = tgUserId;
  writeStoredUid(tgUserId);
}

/** Cookie 被 WebView 拒收、失效或后端尚不支持时，当前文档生命周期内锁定回退 X-Init-Data。 */
export function disableTelegramCookieMode(): void {
  cookieMode = 'disabled';
  readyTelegramUid = null;
  writeStoredUid(null);
}

export function __resetTelegramCookieSessionForTests(): void {
  cookieMode = 'unknown';
  readyTelegramUid = null;
  writeStoredUid(null);
}
