'use client';

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';

/** 按住左边的把手上下拖；键盘上按上下键。松手才算数。 */
export function SortableRows<T extends { id: string }>({
  items,
  nameOf,
  onSort,
  children,
}: {
  items: T[];
  nameOf: (item: T) => string;
  onSort: (ids: string[]) => void;
  children: (item: T) => ReactNode;
}) {
  const box = useRef<HTMLUListElement>(null);
  /** 正在拖的那个，和拖到现在的先后；没在拖是 null */
  const [drag, setDrag] = useState<{ id: string; ids: string[] } | null>(null);
  const natural = items.map(({ id }) => id);
  const ids = drag?.ids ?? natural;

  const move = (event: PointerEvent) => {
    if (!drag || !box.current) return;
    // 手指越过哪几行的中线，就排到第几个；自己那行不算
    const rows = [...box.current.children].filter(
      (row) => (row as HTMLElement).dataset.id !== drag.id
    );
    const above = rows.filter((row) => {
      const { top, height } = row.getBoundingClientRect();
      return event.clientY > top + height / 2;
    }).length;
    const next = drag.ids.filter((id) => id !== drag.id);
    next.splice(above, 0, drag.id);
    if (next.join() !== drag.ids.join()) setDrag({ id: drag.id, ids: next });
  };
  const drop = () => {
    if (drag && drag.ids.join() !== natural.join()) onSort(drag.ids);
    setDrag(null);
  };
  const nudge = (event: KeyboardEvent, id: string) => {
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
    const to = natural.indexOf(id) + by;
    if (!by || to < 0 || to >= natural.length) return;
    event.preventDefault();
    const next = natural.filter((item) => item !== id);
    next.splice(to, 0, id);
    onSort(next);
  };
  return (
    // 拖的时候只换显示的先后、不挪元素：元素一挪，浏览器就不再把松手告诉它了
    <ul ref={box} className="flex flex-col">
      {items.map((item) => (
        <li
          key={item.id}
          data-id={item.id}
          style={{ order: ids.indexOf(item.id) }}
          className={cn(
            'flex min-h-11 items-center rounded-xl',
            drag?.id === item.id && 'bg-primary/10'
          )}
        >
          {items.length > 1 ? (
            <button
              type="button"
              aria-label={`拖动排序：${nameOf(item)}`}
              // 弹层自己的下拉关闭要避开这里，见 use-pull-down-close.ts
              data-drag-handle
              onPointerDown={(event) => {
                event.currentTarget.setPointerCapture(event.pointerId);
                setDrag({ id: item.id, ids: natural });
              }}
              onPointerMove={move}
              onPointerUp={drop}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(event) => nudge(event, item.id)}
              className="-ml-1 grid h-11 w-9 shrink-0 cursor-grab touch-none place-items-center text-muted-foreground"
            >
              <GripVertical className="size-4" aria-hidden />
            </button>
          ) : null}
          {children(item)}
        </li>
      ))}
    </ul>
  );
}
