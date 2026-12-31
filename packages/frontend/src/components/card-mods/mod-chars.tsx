import { CARD_MOD_LIMITS, cardModChars, cardModFacts, type CardModContent } from '@miniapp/shared';
import { cn } from '@/lib/utils';

/** 超过上限多少字；没超是 0 */
export const modExcess = (content: CardModContent) =>
  Math.max(0, cardModChars(cardModFacts(content)) - CARD_MOD_LIMITS.chars);
export const excessText = (excess: number) =>
  `超出 ${excess.toLocaleString('en-US')} 字，删短后才能用`;

/** 会发给模型的字数。样式和文本规则不算，所以和各栏目自己的字数对不上是正常的。 */
export function CharCount({ content }: { content: CardModContent }) {
  const chars = cardModChars(cardModFacts(content));
  return (
    <span className={cn('whitespace-nowrap', modExcess(content) > 0 && 'text-destructive')}>
      {chars.toLocaleString('en-US')} / {CARD_MOD_LIMITS.chars.toLocaleString('en-US')} 字
    </span>
  );
}
