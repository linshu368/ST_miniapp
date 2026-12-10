/**
 * 简介里有没有本人的邀请链接。只认链接不认文字（文字用户可以随便改）：
 *   t.me/<bot>?startapp=inv_<code>      （复制出去的主 Mini App 短链）
 *   t.me/<bot>/<短名>?startapp=inv_<code>（邀请中心发出去的旧形态）
 * 前面带不带 https://、大小写都不论；码后面紧跟字母数字的不算（防 AB12CD345 这种别人的码）。
 */
import { INVITE_START_PARAM_PREFIX } from '@miniapp/shared';

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildBioLink(botUsername: string, code: string): string {
  return `t.me/${botUsername}?startapp=${INVITE_START_PARAM_PREFIX}${code}`;
}

export function bioHasOwnLink(
  bio: string,
  input: { botUsername: string; shortName: string; code: string }
): boolean {
  const pattern = new RegExp(
    `(?:https?://)?t\\.me/${escape(input.botUsername)}(?:/${escape(input.shortName)})?` +
      `\\?startapp=${escape(INVITE_START_PARAM_PREFIX)}${escape(input.code)}(?![A-Za-z0-9])`,
    'i'
  );
  return pattern.test(bio);
}
