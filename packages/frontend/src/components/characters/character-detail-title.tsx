'use client';

import { useLayoutEffect, useRef } from 'react';
import type { CharacterSummary } from '@miniapp/shared';

import { SheetTitle } from '@/components/ui/sheet';
import { CardNameMark } from './world-card-badge';

/**
 * 详情顶栏的名字只占一行。大世界卡的名字多是一整句话，顶栏放不下时告诉外面，
 * 由正文在封面下面写出全名；放得下的卡不重复写。
 */
export function CharacterDetailTitle({
  character,
  onCutOff,
}: {
  character: CharacterSummary | undefined;
  onCutOff: (cutOff: boolean) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const name = character?.name;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    // 绘制前就量好，正文不会先出来再往下跳
    const measure = () => onCutOff(node.scrollWidth > node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [name, onCutOff]);
  return (
    <SheetTitle className="flex items-center gap-1.5 text-[17px] font-semibold tracking-tight">
      <span ref={ref} className="truncate">
        {name ?? '角色详情'}
      </span>
      <CardNameMark character={character} />
    </SheetTitle>
  );
}
