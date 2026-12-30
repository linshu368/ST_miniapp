import { useLayoutEffect, type RefObject } from 'react';
import { applyReadableInk } from '@/lib/advanced-card/stage-color';

/** 作者的样式换了、昼夜切了，都重新配一次整页字色 */
export function useReadableInk(page: RefObject<HTMLElement>, css: string): void {
  useLayoutEffect(() => {
    const node = page.current;
    if (!css || !node) return;
    const apply = () => applyReadableInk(node);
    apply();
    // 昼夜切换只改根节点的类名，不会重新渲染这里
    const observer = new MutationObserver(apply);
    observer.observe(node.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => {
      observer.disconnect();
      node.style.color = '';
    };
  }, [page, css]);
}
