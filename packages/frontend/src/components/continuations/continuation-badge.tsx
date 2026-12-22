import type { CharacterSummary } from '@miniapp/shared';
import { cn } from '@/lib/utils';

/** 卡片封面右上角的「续章」标记：和角色卡同等身份，只靠这个区分。 */
export function ContinuationBadge({
  character,
  className,
}: {
  character: Pick<CharacterSummary, 'kind'>;
  className?: string;
}) {
  if (character.kind !== 'continuation') return null;
  return (
    <span
      className={cn(
        'pointer-events-none absolute right-2 top-2 z-20 rounded-md bg-primary/90 px-1.5 py-1 text-[10px] font-semibold leading-none text-primary-foreground shadow-[0_2px_8px_rgba(0,0,0,0.25)]',
        className
      )}
    >
      续章
    </span>
  );
}

/** 续章卡底部那行：基于哪张卡 · 第几轮（替代标签行）。 */
export function continuationTagLine(character: CharacterSummary): string | null {
  const mark = character.continuation;
  return character.kind === 'continuation' && mark
    ? `${mark.base_character_name} · 第 ${mark.story_turns} 轮`
    : null;
}
