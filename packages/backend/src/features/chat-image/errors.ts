import type { ChatImageErrorCode } from '@miniapp/shared';

/**
 * 画图过程中的失败。code 写进图片记录给前端选提示语；detail 只进日志，说明具体卡在哪一步。
 * detail 只放固定的短码，不放上游返回的原文（可能带提示词）。
 */
export class ChatImageError extends Error {
  constructor(
    readonly code: ChatImageErrorCode,
    readonly detail: string,
    options?: ErrorOptions
  ) {
    super(detail, options);
    this.name = 'ChatImageError';
  }
}

export function transportDetail(prefix: string, error: unknown): string {
  return `${prefix}_${error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'unreachable'}`;
}
