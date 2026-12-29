import { Globe } from 'lucide-react';
import type { CharacterSummary } from '@miniapp/shared';
import { cn } from '@/lib/utils';

/** 封面右上角的「大世界」：和纯文本卡是两种玩法，只靠这个区分；纯文本卡不标。 */
export function WorldCardBadge({
  character,
  className,
}: {
  character: Pick<CharacterSummary, 'card_format'>;
  className?: string;
}) {
  if (character.card_format !== 'advanced') return null;
  return (
    <span
      className={cn(
        'pointer-events-none absolute right-2 top-2 z-20 inline-flex items-center gap-[3px] rounded-full border border-white/20 bg-[rgb(14_10_13/0.6)] px-[7px] py-1 text-[10.5px] leading-none tracking-[0.06em] text-white',
        className
      )}
    >
      <Globe className="size-[11px] text-[#e8c98f]" strokeWidth={2} aria-hidden />
      大世界
    </span>
  );
}

/** 角色资料里跟在名字后面的小标：续章或大世界，普通纯文本卡没有。 */
export function CardNameMark({
  character,
}: {
  character: Pick<CharacterSummary, 'kind' | 'card_format'> | undefined;
}) {
  const label =
    character?.kind === 'continuation'
      ? '续章'
      : character?.card_format === 'advanced'
        ? '大世界'
        : null;
  return label ? (
    <span className="shrink-0 rounded-md bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
      {label}
    </span>
  ) : null;
}
