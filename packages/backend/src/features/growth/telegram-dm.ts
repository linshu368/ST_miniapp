/**
 * Bot 主动私信（sendMessage）的共用部分：北京时间免打扰判断、单条发送与失败归类。
 * 沉默召回与 VIP 续费私信共用。sendMessage 不幂等，所以这里只发一次、5 秒超时、不重试；
 * 「同一个人只发一次」由各自的投递表主键占坑保证。
 */
import { buildMiniappDeepLink } from '../../lib/telegram-links.js';
import { config } from '../../platform/config.js';
import { clientFetch } from '../../platform/observability/fetch.js';

const TELEGRAM_SEND_TIMEOUT_MS = 5_000;
export const DEFAULT_QUIET_START_MINUTE_CN = 30; // 00:30 Asia/Shanghai
export const DEFAULT_QUIET_END_MINUTE_CN = 510; // 08:30 Asia/Shanghai

export type TelegramSendStatus = 'sent' | 'forbidden_403' | 'chat_not_found' | 'error';

export interface TelegramSendResult {
  status: TelegramSendStatus;
  messageId: number | null;
  errorCode: number | null;
  errorDetail: string | null;
}

export interface TelegramDmPayload {
  /** HTML（parse_mode=HTML），动态内容调用方先转义 */
  text: string;
  buttonText: string;
  /** https 的小程序页面地址；为 null 时按钮退回到小程序深链 */
  webAppUrl: string | null;
}

export function getShanghaiMinuteOfDay(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

export function isInQuietHoursCn(
  now: Date,
  startMinuteCn = DEFAULT_QUIET_START_MINUTE_CN,
  endMinuteCn = DEFAULT_QUIET_END_MINUTE_CN
): boolean {
  if (startMinuteCn === endMinuteCn) return false;
  const current = getShanghaiMinuteOfDay(now);
  if (startMinuteCn < endMinuteCn) {
    return current >= startMinuteCn && current < endMinuteCn;
  }
  return current >= startMinuteCn || current < endMinuteCn;
}

/** 小程序内页面的 web_app 地址；FRONTEND_URL 不是 https（本地/未配置）时返回 null，按钮改走深链。 */
export function miniappWebAppUrl(frontendUrl: string, path: string): string | null {
  const trimmed = frontendUrl.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  return `${trimmed.replace(/\/+$/, '')}${path}`;
}

export function classifyTelegramSendFailure(
  httpStatus: number,
  description?: string
): Exclude<TelegramSendStatus, 'sent'> {
  if (httpStatus === 403) return 'forbidden_403';
  const lower = (description ?? '').toLowerCase();
  if (httpStatus === 400 && lower.includes('chat not found')) return 'chat_not_found';
  if (lower.includes('blocked') || lower.includes("can't initiate conversation")) {
    return 'forbidden_403';
  }
  return 'error';
}

export type TelegramDmSender = (
  tgId: string,
  payload: TelegramDmPayload
) => Promise<TelegramSendResult>;

/**
 * @param operation 外呼观测里的操作名（如 growth.bot_silence_recall.telegram）
 * @param deepLinkStartParam 没有 web_app 地址时深链带的 startapp 参数
 */
export function createTelegramDmSender(
  operation: string,
  deepLinkStartParam: string
): TelegramDmSender {
  const fetch = clientFetch(operation, 'telegram');
  return async (tgId, payload) => {
    const fallbackDeepLink = payload.webAppUrl
      ? null
      : await buildMiniappDeepLink(deepLinkStartParam);
    const button = payload.webAppUrl
      ? { text: payload.buttonText, web_app: { url: payload.webAppUrl } }
      : fallbackDeepLink
        ? { text: payload.buttonText, url: fallbackDeepLink }
        : null;

    try {
      const response = await fetch(
        `https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            chat_id: tgId,
            text: payload.text,
            parse_mode: 'HTML',
            link_preview_options: { is_disabled: true },
            ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
          }),
          signal: AbortSignal.timeout(TELEGRAM_SEND_TIMEOUT_MS),
        }
      );
      const body = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error_code?: number;
        description?: string;
        result?: { message_id?: number };
      };
      if (response.ok && body.ok) {
        return {
          status: 'sent',
          messageId: typeof body.result?.message_id === 'number' ? body.result.message_id : null,
          errorCode: null,
          errorDetail: null,
        };
      }
      const code = typeof body.error_code === 'number' ? body.error_code : response.status;
      return {
        status: classifyTelegramSendFailure(code, body.description),
        messageId: null,
        errorCode: code,
        errorDetail: (body.description ?? `HTTP ${response.status}`).slice(0, 200),
      };
    } catch (err) {
      return {
        status: 'error',
        messageId: null,
        errorCode: null,
        errorDetail: err instanceof Error ? err.message.slice(0, 200) : 'send_failed',
      };
    }
  };
}
