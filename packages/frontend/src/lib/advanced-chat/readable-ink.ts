import { useLayoutEffect, type RefObject } from 'react';
import { applyReadableInk } from '@/lib/advanced-card/stage-color';

/** 作者的样式或背景图换了、昼夜切了，都重新配一次内容区的字色 */
export function useReadableInk(
  stage: RefObject<HTMLElement>,
  css: string,
  backgroundUrl: string | null
): void {
  useLayoutEffect(() => {
    const node = stage.current;
    if (!node) return;
    const apply = () => applyReadableInk(node);
    apply();
    // 昼夜切换只改根节点的类名，不会重新渲染这里
    const observer = new MutationObserver(apply);
    observer.observe(node.ownerDocument.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, [stage, css, backgroundUrl]);
}
