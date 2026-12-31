import { isIP } from 'node:net';
import { httpsPaymentUrl } from './epay-protocol.js';

const MAX_FORM_FIELDS = 40;
const ALIPAY_ALLOWED_HOSTS = new Set(['onlinepay.jkopay.com']);
const ALIPAY_ALLOWED_SUFFIXES = ['.alipay.com', '.alipayplus.com', '.antom.com'];
export const WECHAT_CHECKMWEB_HOST = 'wx.tenpay.com';
const WECHAT_CHECKMWEB_PATH = '/cgi-bin/mmpayweb-bin/checkmweb';
const WECHAT_DEEPLINK_PREFIX = 'weixin://wap/pay?';

export function resolveBridgeBaseUrl(
  configuredBaseUrl: string,
  notifyUrl: string,
  returnUrl = ''
): string | null {
  const explicit = httpsPaymentUrl(configuredBaseUrl);
  if (explicit && !explicit.search && !explicit.hash) {
    return explicit.toString().replace(/\/+$/, '');
  }
  // 优先从 notifyUrl 推导：notifyUrl 必然是后端自身域名，避免 returnUrl 指向前端时推导成 404。
  const fallback = httpsPaymentUrl(notifyUrl) ?? httpsPaymentUrl(returnUrl);
  if (!fallback) return null;
  return `${fallback.origin}/api/payment/bridge`;
}

export function buildUpstreamHostAllowlist(hosts: string[], epayBaseUrl: string): Set<string> {
  const set = new Set<string>();
  for (const host of hosts) {
    const cleaned = host.trim().toLowerCase();
    if (cleaned && isIP(cleaned) === 0) set.add(cleaned);
  }
  const epayUrl = httpsPaymentUrl(epayBaseUrl);
  if (epayUrl && isIP(epayUrl.hostname) === 0) {
    set.add(epayUrl.hostname.toLowerCase());
  }
  return set;
}

export function parseAlipayBridgeHtml(html: string):
  | {
      ok: true;
      action: string;
      method: 'POST' | 'GET';
      charset: string;
      fields: Record<string, string>;
    }
  | { ok: false; reason: string } {
  const rawLiteral = extractJsStringAssignment(html, 'payInfoStr');
  if (!rawLiteral) return { ok: false, reason: 'alipay_payinfo_missing' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawLiteral);
  } catch {
    return { ok: false, reason: 'alipay_payinfo_invalid_json' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'alipay_payinfo_invalid_shape' };
  }

  const normalized = normalizeAlipayInfo(parsed as Record<string, unknown>);
  if (!normalized) return { ok: false, reason: 'alipay_payinfo_invalid_fields' };
  if (!isAllowedAlipayAction(normalized.action)) {
    return { ok: false, reason: 'alipay_action_not_allowed' };
  }
  return { ok: true, ...normalized };
}

export function parseWechatCheckmwebUrl(html: string): string | null {
  const raw = extractJsStringAssignment(html, 'paymentUrl');
  if (!raw) return null;
  const parsed = httpsPaymentUrl(raw);
  if (!parsed) return null;
  if (parsed.hostname.toLowerCase() !== WECHAT_CHECKMWEB_HOST) return null;
  if (parsed.pathname !== WECHAT_CHECKMWEB_PATH) return null;
  return parsed.toString();
}

export function parseWechatDeeplink(html: string): string | null {
  const match = html.match(/weixin:\/\/wap\/pay\?[^"'\s<>]{10,2000}/);
  if (!match) return null;
  const candidate = match[0];
  if (!candidate.startsWith(WECHAT_DEEPLINK_PREFIX) || candidate.length > 2_048) return null;
  if (/[\r\n\t"'<>\\]/.test(candidate)) return null;
  return candidate;
}

function normalizeAlipayInfo(raw: Record<string, unknown>): {
  action: string;
  method: 'POST' | 'GET';
  charset: string;
  fields: Record<string, string>;
} | null {
  let source = raw;
  const redirectForm = raw.redirectActionForm;
  if (redirectForm && typeof redirectForm === 'object' && !Array.isArray(redirectForm)) {
    const rf = redirectForm as Record<string, unknown>;
    const params =
      rf.parameters && typeof rf.parameters === 'object' && !Array.isArray(rf.parameters)
        ? (rf.parameters as Record<string, unknown>)
        : {};
    source = {
      ...params,
      action: rf.redirectUrl,
      method: rf.method,
    };
  }

  const action = typeof source.action === 'string' ? source.action.trim() : '';
  if (!action) return null;
  const rawMethod = typeof source.method === 'string' ? source.method.toUpperCase() : 'POST';
  if (rawMethod !== 'POST' && rawMethod !== 'GET') return null;
  const rawCharset = typeof source._input_charset === 'string' ? source._input_charset.trim() : '';
  const charset = /^[A-Za-z0-9_-]{2,20}$/.test(rawCharset) ? rawCharset : 'UTF-8';

  const fields: Record<string, string> = {};
  const keys = Object.keys(source).filter((k) => k !== 'action' && k !== 'method');
  if (keys.length === 0 || keys.length > MAX_FORM_FIELDS) return null;
  for (const key of keys) {
    const value = source[key];
    if (typeof value === 'string') {
      fields[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      fields[key] = String(value);
    } else {
      return null;
    }
  }
  return { action, method: rawMethod, charset, fields };
}

export function isAllowedAlipayAction(value: string): boolean {
  const url = httpsPaymentUrl(value);
  if (!url) return false;
  const host = url.hostname.toLowerCase();
  if (ALIPAY_ALLOWED_HOSTS.has(host)) return true;
  return ALIPAY_ALLOWED_SUFFIXES.some(
    (suffix) => host === suffix.slice(1) || host.endsWith(suffix)
  );
}

export function buildAlipayAppDeeplink(wapPayUrl: string): string {
  return `alipays://platformapi/startapp?appId=20000067&url=${encodeURIComponent(wapPayUrl)}`;
}

const MAX_ANDROID_INTENT_URL_LENGTH = 3_500;

/**
 * 为 Android App 内置支付 WebView（PaymentNavigationHelper）构造带官方 WAP 回落的支付宝 intent://：
 * 已装支付宝时毫秒级直唤客户端，未装时自动回落 wapPayUrl，无需等待支付宝 H5 中转页加载。
 */
export function buildAlipayAndroidIntentUrl(wapPayUrl: string): string | undefined {
  const intentUrl = `intent://platformapi/startapp?appId=20000067&url=${encodeURIComponent(wapPayUrl)}#Intent;scheme=alipays;package=com.eg.android.AlipayGphone;S.browser_fallback_url=${encodeURIComponent(wapPayUrl)};end`;
  return intentUrl.length <= MAX_ANDROID_INTENT_URL_LENGTH ? intentUrl : undefined;
}

/**
 * 为纯 Android Chrome / Custom Tabs 构造微信支付 intent:// 兜底链接：
 * 首次自动拉起仍走裸 weixin:// 兼容国产 ROM 微信双开；当 Chrome 拦截裸 scheme 或首次手点未跳走时，
 * 切到 intent:// 由用户手势直唤 com.tencent.mm。
 */
export function buildWechatAndroidIntentUrl(deeplink: string): string | undefined {
  if (!deeplink.startsWith(WECHAT_DEEPLINK_PREFIX)) return undefined;
  if (/[\r\n\t"'<>\\]/.test(deeplink)) return undefined;
  const tail = deeplink.slice('weixin://'.length);
  const intentUrl = `intent://${tail}#Intent;scheme=weixin;package=com.tencent.mm;end`;
  return intentUrl.length <= MAX_ANDROID_INTENT_URL_LENGTH ? intentUrl : undefined;
}

function extractJsStringAssignment(html: string, varName: string): string | null {
  const pattern = new RegExp(`\\bvar\\s+${varName}\\s*=\\s*(['"])`);
  const match = pattern.exec(html);
  if (!match) return null;
  const quote = match[1];
  let index = match.index + match[0].length;
  let out = '';

  while (index < html.length) {
    const ch = html[index];
    if (ch === undefined) return null;
    if (ch === quote) return out;
    if (ch === '\\') {
      index += 1;
      const esc = html[index];
      if (esc === undefined) return null;
      if (esc === 'u') {
        const hex = html.slice(index + 1, index + 5);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) return null;
        out += String.fromCharCode(Number.parseInt(hex, 16));
        index += 5;
        continue;
      }
      out += decodeSimpleEscape(esc);
      index += 1;
      continue;
    }
    out += ch;
    index += 1;
  }
  return null;
}

function decodeSimpleEscape(ch: string): string {
  switch (ch) {
    case 'n':
      return '\n';
    case 'r':
      return '\r';
    case 't':
      return '\t';
    case "'":
    case '"':
    case '\\':
    case '/':
      return ch;
    default:
      return `\\${ch}`;
  }
}
