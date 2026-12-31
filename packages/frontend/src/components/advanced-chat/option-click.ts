import type { MouseEvent } from 'react';
import { writeMemoryDraft } from '@/hooks/use-memory-draft';
import { optionAt } from '@/lib/advanced-chat/pick-option';
import { fillAdvancedDraft } from './advanced-composer';

/**
 * 点回复里的选项，把文字填进输入框，由玩家自己发。
 * 日历的卡会写明哪些能点（`data-action="append-textinput"`），哪条回复都认；
 * 其他的卡靠样子认，只认最后一条，免得翻旧消息时误触。
 */
export function pickOption(
  event: MouseEvent<HTMLElement>,
  draftKey: string | null,
  /** 最后一条回复的 data-msg-scope；正在写或最后一条不是回复时是 null */
  latestScope: string | null
): boolean {
  if (!(event.target instanceof Element)) return false;
  const reply = event.target.closest<HTMLElement>('[data-msg-scope][data-role="assistant"]');
  if (!reply) return false;
  const marked = event.target.closest<HTMLElement>('[data-action="append-textinput"]');
  const markedText = (marked?.dataset.value || marked?.textContent || '').trim();
  if (markedText) {
    event.preventDefault();
    fillAdvancedDraft(draftKey, markedText);
    return true;
  }
  if (reply.dataset.msgScope !== latestScope) return false;
  const text = optionAt({ target: event.target, x: event.clientX, y: event.clientY }, reply);
  if (!text) return false;
  event.preventDefault();
  replacePick(draftKey, text);
  return true;
}

let lastPick = '';
/** 改主意点了另一条就换掉刚才那条；玩家自己打的字留着 */
function replacePick(draftKey: string | null, text: string): void {
  const picked = lastPick;
  lastPick = text;
  writeMemoryDraft(draftKey, (current) => {
    if (!current.trim()) return text;
    if (picked && (current === picked || current.endsWith(`\n${picked}`)))
      return current.slice(0, -picked.length) + text;
    return `${current}\n${text}`;
  });
}
