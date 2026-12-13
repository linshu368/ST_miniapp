/**
 * 用 bot getChat 读用户 Telegram 简介。
 * 私聊 chat_id 就是用户 TG id；bot 没法看到这个人（没跟 bot 说过话等）时 Telegram 回 400 chat not found。
 * 只返回分类结果，简介原文不出本模块之外的日志。
 */
import { config } from '../../platform/config.js';
import { clientFetch } from '../../platform/observability/fetch.js';

const fetch = clientFetch('bio_link.telegram', 'telegram');
const TIMEOUT_MS = 5_000;

export type TelegramBioRead =
  | { kind: 'ok'; bio: string }
  /** 400 / 403：bot 看不到这个人，需要用户先点一下 bot */
  | { kind: 'unreadable' }
  /** 超时、5xx、429、没配 bot token：这次没读成，稍后再试 */
  | { kind: 'unknown'; reason: string };

export async function readTelegramBio(telegramUserId: string): Promise<TelegramBioRead> {
  if (!config.telegramBotToken) return { kind: 'unknown', reason: 'no_bot_token' };
  const url = new URL(`https://api.telegram.org/bot${config.telegramBotToken}/getChat`);
  url.searchParams.set('chat_id', telegramUserId);
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    // clientFetch 已记外呼失败（含超时），这里只给分类。
    return { kind: 'unknown', reason: 'network' };
  }
  if (response.status === 400 || response.status === 403) return { kind: 'unreadable' };
  if (!response.ok) return { kind: 'unknown', reason: `http_${response.status}` };
  const payload = (await response.json().catch(() => null)) as {
    ok?: boolean;
    result?: { bio?: unknown };
  } | null;
  if (!payload?.ok) return { kind: 'unknown', reason: 'bad_payload' };
  const bio = payload.result?.bio;
  return { kind: 'ok', bio: typeof bio === 'string' ? bio : '' };
}
