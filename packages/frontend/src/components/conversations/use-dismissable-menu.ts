'use client';

import { useEffect, useRef, useState, type FocusEvent, type SyntheticEvent } from 'react';

/**
 * 「⋯」菜单（<details>）的收起规则：点菜单外面，或用键盘把焦点移出去。
 *
 * 不能用「失焦且 relatedTarget 不在菜单里就收」：iOS WebKit 点按钮不会把焦点给按钮，
 * relatedTarget 是 null，菜单会在点击送达前先收起，按钮点了没反应
 * （12-09 iOS 用户在对话页删不掉对话）。所以点按交给 pointerdown 判断，
 * 失焦只处理焦点明确落到菜单外的情况（键盘 Tab）。
 */
export function useDismissableMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      const menu = ref.current;
      if (menu && !menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [open]);

  return {
    ref,
    close: () => {
      if (ref.current) ref.current.open = false;
    },
    menuProps: {
      ref,
      onToggle: (event: SyntheticEvent<HTMLDetailsElement>) => setOpen(event.currentTarget.open),
      onBlur: (event: FocusEvent<HTMLDetailsElement>) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) event.currentTarget.open = false;
      },
    },
  };
}
