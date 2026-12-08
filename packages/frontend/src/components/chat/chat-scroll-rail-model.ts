import { splitEditableReply, type ChatMessage } from '@miniapp/shared';

/** 标记最多 13 个：当前轮在中间，前后各 6 轮。几百轮也只画这么多。 */
export const RAIL_SLOTS = 13;
export const RAIL_HALF = 6;

/** 窗口第一格对应第几个已加载轮次，让 k 尽量落在中间。 */
export function railWindowStart(k: number, loaded: number): number {
  const slots = Math.min(RAIL_SLOTS, loaded);
  return Math.max(0, Math.min(loaded - slots, k - RAIL_HALF));
}

/** tops 升序；返回最后一个 top ≤ y 的下标（都大于 y 时为 0）。 */
export function turnAt(tops: readonly number[], y: number): number {
  let lo = 0;
  let hi = tops.length - 1;
  let answer = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid]! <= y) {
      answer = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return answer;
}

export type RailSlotState = 'act' | 'f1' | 'f2' | '';

/** 每个槽位的样子：选中的那格最显眼；窗口外还有轮次时，靠外的两格变淡。 */
export function railSlotState(
  slot: number,
  slots: number,
  start: number,
  loaded: number,
  selected: number
): RailSlotState {
  if (start + slot === selected) return 'act';
  const above = start > 0;
  const below = start + slots < loaded;
  if ((above && slot === 0) || (below && slot === slots - 1)) return 'f2';
  if ((above && slot === 1) || (below && slot === slots - 2)) return 'f1';
  return '';
}

export interface TurnPreview {
  user: string;
  reply: string;
}

const MARKUP = /<[^>]+>|[*_~`#>|]|\[\/?(?:choices?|status|memory)[^\]]*\]/gi;

function plain(text: string, limit: number): string {
  return text.replace(MARKUP, '').replace(/\s+/g, ' ').trim().slice(0, limit);
}

/** 卡片只要一轮：用户那句话和回复开头。拖动时按需取，不随流式更新整体重算。 */
export function turnPreview(messages: readonly ChatMessage[], turnIndex: number): TurnPreview {
  let user = '';
  let reply = '';
  for (const message of messages) {
    if (message.turn_index !== turnIndex || message.deleted) continue;
    if (message.role === 'user') user = plain(message.content, 80);
    else if (message.role === 'assistant')
      reply = plain(splitEditableReply(message.content).body, 140);
  }
  return { user, reply };
}
