import type { CardFormat } from '@miniapp/shared';

/** 列表和详情里的卡类型：只有大世界卡带上，纯文本卡缺省，整个大厅的响应不因此变大。 */
export function cardFormatMark(format: string | null | undefined): { card_format?: CardFormat } {
  return format === 'advanced' ? { card_format: 'advanced' } : {};
}
